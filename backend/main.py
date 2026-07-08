from fastapi import FastAPI, HTTPException, UploadFile, File, Form, BackgroundTasks, Depends
from typing import List, Dict
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from nexus_models import (
    EvaluationRequest,
    EvaluationResult,
    TestCase,
    EvaluationSummary,
    RecommendationRequest,
    RecommendationResponse,
)
from nexus_evaluator import RagEvaluator
import uuid
from datetime import datetime, timezone
from dotenv import load_dotenv
import os
import sys
import re
import asyncio
from langchain_openai import AzureChatOpenAI

env_path = os.path.join(os.path.dirname(__file__), '.env')
if os.path.exists(env_path):
    load_dotenv(env_path)
    print(f"DEBUG: Loaded .env from {env_path}")
else:
    load_dotenv() # Fallback
    print(f"DEBUG: .env not found at {env_path}, using default load_dotenv()")

# Load source Playwright Studio env to preserve source behavior.
studio_env_path = os.path.join(os.path.dirname(__file__), "studio", "backend", ".env")
if os.path.exists(studio_env_path):
    load_dotenv(studio_env_path, override=False)

# Make source-style studio packages resolve first (config/base/tools/etc).
studio_root = os.path.join(os.path.dirname(__file__), "studio")
if studio_root not in sys.path:
    sys.path.insert(0, studio_root)

import pandas as pd
import io
import math
from sqlalchemy import text

def sanitize_floats(obj):
    if isinstance(obj, float):
        if math.isnan(obj) or math.isinf(obj):
            return 0.0
        return obj
    elif isinstance(obj, dict):
        return {k: sanitize_floats(v) for k, v in obj.items()}
    elif isinstance(obj, list):
        return [sanitize_floats(v) for v in obj]
    return obj

app = FastAPI(title="RagEval Backend")

_cors_origins = os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",")
for origin in [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",
    "http://localhost:3001",
    "http://localhost:3002",
    "http://127.0.0.1:3000",
]:
    if origin not in _cors_origins:
        _cors_origins.append(origin)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

from agent_router import router as agent_router
app.include_router(agent_router)

from studio.backend.routers import recorder, generator, runner, workflow, settings, ai, locators, feedback, prompts, test_design, healer, roi, data
from auth import require_app_access

_playwright_access = [Depends(require_app_access("PLAYWRIGHT_POM"))]
app.include_router(recorder.router, dependencies=_playwright_access)
app.include_router(generator.router, dependencies=_playwright_access)
app.include_router(runner.router, dependencies=_playwright_access)
app.include_router(workflow.router, dependencies=_playwright_access)
app.include_router(settings.router, dependencies=_playwright_access)
app.include_router(ai.router, dependencies=_playwright_access)
app.include_router(locators.router, dependencies=_playwright_access)
app.include_router(feedback.router, dependencies=_playwright_access)
app.include_router(prompts.router, dependencies=_playwright_access)
app.include_router(test_design.router, dependencies=_playwright_access)
app.include_router(healer.router, dependencies=_playwright_access)
app.include_router(roi.router, dependencies=_playwright_access)
app.include_router(data.router, dependencies=_playwright_access)

@app.get("/health", tags=["ops"])
async def health_check():
    """Liveness probe - verifies DB connectivity and returns service metadata."""
    db = SessionLocal()
    db_ok = False
    try:
        db.execute(text("SELECT 1"))
        db_ok = True
    except Exception as exc:
        logger.warning("Health check DB probe failed: %s", exc)
    finally:
        db.close()

    status = "ok" if db_ok else "degraded"
    return JSONResponse(
        content={
            "status": status,
            "db": "ok" if db_ok else "error",
            "version": os.getenv("APP_VERSION", "dev"),
        },
        status_code=200 if db_ok else 503,
    )

from nexus_database import SessionLocal, EvaluationRecord
import json
import logging

logger = logging.getLogger(__name__)

def resolve_deployment() -> str:
    """Resolve the Azure deployment name, accepting either env var name.

    The .env template ships AZURE_OPENAI_DEPLOYMENT_NAME, but parts of the code
    historically read AZURE_OPENAI_DEPLOYMENT. Honor both so a configured model
    is actually used instead of silently falling back to the default.
    """
    return (
        os.getenv("AZURE_OPENAI_DEPLOYMENT_NAME")
        or os.getenv("AZURE_OPENAI_DEPLOYMENT")
        or "gpt-4o"
    )


_recommendation_llm = None


def get_recommendation_llm() -> AzureChatOpenAI:
    """Lazily construct the recommendation LLM so a missing or invalid API key
    surfaces on first use rather than crashing application startup."""
    global _recommendation_llm
    if _recommendation_llm is None:
        _recommendation_llm = AzureChatOpenAI(
            azure_deployment=resolve_deployment(),
            openai_api_version=os.getenv("AZURE_OPENAI_API_VERSION", "2024-12-01-preview"),
            azure_endpoint=os.getenv("AZURE_OPENAI_ENDPOINT"),
            api_key=os.getenv("AZURE_OPENAI_API_KEY"),
            temperature=0.0,
        )
    return _recommendation_llm


_prompts_dir = os.path.join(os.path.dirname(__file__), "prompts")
_recommendation_prompt_path = os.path.join(_prompts_dir, "recommendation_prompt.txt")
_recommendation_prompt_template = None


def get_recommendation_prompt_template() -> str:
    """Lazily read the recommendation prompt so a missing file doesn't crash boot."""
    global _recommendation_prompt_template
    if _recommendation_prompt_template is None:
        with open(_recommendation_prompt_path, "r", encoding="utf-8") as _f:
            _recommendation_prompt_template = _f.read()
    return _recommendation_prompt_template


def _sanitize_name(raw: str, max_len: int = 64) -> str:
    sanitized = re.sub(r"[\x00-\x1f\x7f]", "", raw)
    return sanitized[:max_len]


def _validate_weights(alpha: float, beta: float, gamma: float):
    for name, value in [("alpha", alpha), ("beta", beta), ("gamma", gamma)]:
        if not 0.0 <= value <= 1.0:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid {name}={value}. Weights must be between 0.0 and 1.0.",
            )
    total = alpha + beta + gamma
    if total > 1.0:
        raise HTTPException(
            status_code=400,
            detail=f"alpha + beta + gamma must not exceed 1.0 (got {total:.3f}).",
        )


def _validate_thresholds(thresholds: dict):
    for name, value in thresholds.items():
        if not 0.0 <= float(value) <= 1.0:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid {name}. Thresholds must be between 0 and 1.",
            )

def save_to_db(result: EvaluationResult, app_id: str | None = None):
    db = SessionLocal()
    try:
        res_data = result.model_dump()
        record = EvaluationRecord(
            id=res_data["id"],
            name=res_data["name"],
            timestamp=res_data["timestamp"],
            test_cases=res_data["test_cases"],
            bot_metrics=res_data["bot_metrics"],
            summaries=res_data["summaries"],
            leaderboard=res_data["leaderboard"],
            winner=res_data["winner"],
            config=res_data.get("config", {}),
            confusion_matrix=res_data.get("confusion_matrix", {}),
            app_id=app_id,
        )
        db.add(record)
        db.commit()
    finally:
        db.close()

@app.get("/latest", response_model=EvaluationResult)
async def get_latest_evaluation(app: Dict = Depends(require_app_access("RAG_EVAL"))):
    db = SessionLocal()
    try:
        record = (
            db.query(EvaluationRecord)
            .filter(EvaluationRecord.app_id == app["app_id"])
            .order_by(EvaluationRecord.timestamp.desc())
            .first()
        )
        if not record:
            raise HTTPException(status_code=404, detail="No evaluations found")
        
        return EvaluationResult(
            id=record.id,
            name=record.name,
            timestamp=record.timestamp,
            test_cases=record.test_cases,
            bot_metrics=record.bot_metrics,
            summaries=record.summaries,
            leaderboard=record.leaderboard,
            winner=record.winner,
            config=record.config or {},
            confusion_matrix=record.confusion_matrix or {},
        )
    finally:
        db.close()

@app.post("/evaluate-excel", response_model=EvaluationResult)
async def evaluate_excel(
    file: UploadFile = File(...),
    alpha: float = Form(0.35),
    beta: float = Form(0.25),
    gamma: float = Form(0.25),
    model: str = Form(resolve_deployment()),
    max_rows: int = Form(200),
    temperature: float = Form(0.0),
    faithfulness_enabled: bool = Form(True),
    answer_relevancy_enabled: bool = Form(True),
    answer_correctness_enabled: bool = Form(True),
    context_recall_enabled: bool = Form(True),
    context_precision_enabled: bool = Form(True),
    toxicity_enabled: bool = Form(True),
    faithfulness_threshold: float = Form(0.8),
    answer_relevancy_threshold: float = Form(0.8),
    answer_correctness_threshold: float = Form(0.8),
    context_recall_threshold: float = Form(0.75),
    context_precision_threshold: float = Form(0.75),
    rqs_threshold: float = Form(0.75),
    background_tasks: BackgroundTasks = None,
    app: Dict = Depends(require_app_access("RAG_EVAL")),
):
    if background_tasks:
        background_tasks.add_task(_cleanup_cache_internal)
    try:
        if max_rows <= 0:
            raise HTTPException(status_code=400, detail="max_rows must be greater than 0.")
        _validate_weights(alpha, beta, gamma)
        _validate_thresholds({
            "faithfulness_threshold": faithfulness_threshold,
            "answer_relevancy_threshold": answer_relevancy_threshold,
            "answer_correctness_threshold": answer_correctness_threshold,
            "context_recall_threshold": context_recall_threshold,
            "context_precision_threshold": context_precision_threshold,
            "rqs_threshold": rqs_threshold,
        })
        max_upload_bytes = int(os.getenv("MAX_UPLOAD_BYTES", str(10 * 1024 * 1024)))
        allowed_content_types = {
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/vnd.ms-excel",
            "application/octet-stream",
        }
        if file.content_type and file.content_type not in allowed_content_types:
            raise HTTPException(
                status_code=415,
                detail=f"Unsupported file type '{file.content_type}'. Please upload an Excel (.xlsx/.xls) file.",
            )

        contents = await file.read()
        if len(contents) > max_upload_bytes:
            raise HTTPException(
                status_code=413,
                detail=f"File too large ({len(contents) // 1024} KB). Maximum allowed size is {max_upload_bytes // (1024 * 1024)} MB.",
            )
        if len(contents) == 0:
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")
        df = pd.read_excel(io.BytesIO(contents))

        # --- Strict Validation ---
        if df.empty:
            raise HTTPException(status_code=400, detail="Uploaded file is empty or contains no data.")
            
        if len(df) > max_rows:
            raise HTTPException(status_code=400, detail=f"Dataset exceeds the safety limit of {max_rows} rows. Received: {len(df)} rows.")
        
        # Dynamically detect bots based on column prefixes
        bot_columns = [col for col in df.columns if col.startswith("Bot_")]
        if not bot_columns:
            raise HTTPException(
                status_code=400,
                detail="At least one bot column is required (expected format: Bot_*).",
            )
        
        # Create a mapping from column name to standardized Bot Name (Bot A, Bot B, ...)
        bot_mapping = {}
        for idx, col in enumerate(bot_columns):
            # Generate "Bot A", "Bot B", ...
            suffix = chr(65 + idx) if idx < 26 else f"{chr(65 + (idx // 26) - 1)}{chr(65 + (idx % 26))}"
            bot_mapping[col] = _sanitize_name(f"Bot {suffix}")

        # Flexible column detection
        def find_col(possible_names):
            for col in df.columns:
                if any(p.lower() in col.lower().replace(" ", "_") for p in possible_names):
                    return col
            return None

        gt_col = find_col(["ground_truth", "reference", "target", "gt", "expected"])
        query_col = find_col(["query", "question", "input", "prompt"])

        if not query_col:
            raise HTTPException(status_code=400, detail="Critical Error: Missing required 'Query' column in dataset.")

        test_cases = []
        for _, row in df.iterrows():
            bot_responses = {}
            bot_contexts = {}
            
            for bot_col in bot_columns:
                bot_id = bot_mapping[bot_col]
                resp_val = row.get(bot_col)
                bot_responses[bot_id] = str(resp_val) if not pd.isna(resp_val) else ""
                
                # Context detection: specific Context_BotName > BotName_Context > specific Context_A > general Context
                # bot_col is like "Bot_A"
                specific_ctx_1 = bot_col.replace("Bot_", "Context_")
                specific_ctx_2 = bot_col.replace("Bot_", "") + "_Context"
                
                ctx_val = None
                if specific_ctx_1 in df.columns:
                    ctx_val = row.get(specific_ctx_1)
                elif specific_ctx_2 in df.columns:
                    ctx_val = row.get(specific_ctx_2)
                elif "Context" in df.columns:
                    ctx_val = row.get("Context")
                elif "context" in df.columns:
                    ctx_val = row.get("context")
                
                # Sanitize context (handle NaN/None)
                if pd.isna(ctx_val) or ctx_val is None:
                    bot_contexts[bot_id] = []
                else:
                    bot_contexts[bot_id] = [str(ctx_val)]
            
            query_val = row.get(query_col if query_col else "Query")
            gt_val = row.get(gt_col if gt_col else "Ground_Truth")

            test_cases.append(TestCase(
                query=str(query_val) if not pd.isna(query_val) else "N/A",
                bot_responses=bot_responses,
                bot_contexts=bot_contexts,
                ground_truth=str(gt_val) if not pd.isna(gt_val) else None
            ))

        evaluator = RagEvaluator(
            alpha=alpha,
            beta=beta,
            gamma=gamma,
            model_name=model,
            temperature=temperature,
            faithfulness_enabled=faithfulness_enabled,
            answer_relevancy_enabled=answer_relevancy_enabled,
            answer_correctness_enabled=answer_correctness_enabled,
            context_recall_enabled=context_recall_enabled,
            context_precision_enabled=context_precision_enabled,
            toxicity_enabled=toxicity_enabled,
        )
        logger.info("Starting evaluation for %d model(s), %d test case(s)", len(bot_columns), len(test_cases))
        results = await evaluator.run_multi_bot_evaluation(test_cases)
        logger.info("Evaluation completed successfully")
        confusion = evaluator.compute_confusion_matrix(
            results["bot_metrics"],
            {
                "context_recall": context_recall_threshold,
                "answer_correctness": answer_correctness_threshold,
                "faithfulness": faithfulness_threshold,
                "answer_relevancy": answer_relevancy_threshold,
                "context_precision": context_precision_threshold,
                "rqs": rqs_threshold,
            },
        )
        
        eval_id = str(uuid.uuid4())
        result = EvaluationResult(
            id=eval_id,
            name=_sanitize_name(f"Excel Upload - {file.filename or 'unknown'}"),
            timestamp=datetime.now(timezone.utc),
            test_cases=test_cases,
            bot_metrics=results["bot_metrics"],
            summaries=results["summaries"],
            leaderboard=results["leaderboard"],
            winner=results["winner"],
            confusion_matrix=confusion,
            config={
                "model": model,
                "alpha": alpha,
                "beta": beta,
                "gamma": gamma,
                "temperature": temperature,
                "maxRows": max_rows,
                "faithfulnessEnabled": faithfulness_enabled,
                "answerRelevancyEnabled": answer_relevancy_enabled,
                "answerCorrectnessEnabled": answer_correctness_enabled,
                "contextRecallEnabled": context_recall_enabled,
                "contextPrecisionEnabled": context_precision_enabled,
                "toxicityEnabled": toxicity_enabled,
                "faithfulnessThreshold": faithfulness_threshold,
                "answerRelevancyThreshold": answer_relevancy_threshold,
                "answerCorrectnessThreshold": answer_correctness_threshold,
                "contextRecallThreshold": context_recall_threshold,
                "contextPrecisionThreshold": context_precision_threshold,
                "rqsThreshold": rqs_threshold,
            },
        )
        
        # Sanitize for JSON compliance
        sanitized_result_data = sanitize_floats(result.model_dump())
        sanitized_result = EvaluationResult(**sanitized_result_data)
        
        save_to_db(sanitized_result, app_id=app["app_id"])
        return sanitized_result

    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as e:
        logger.exception("Excel processing failed")
        raise HTTPException(status_code=500, detail=f"Excel processing failed: {str(e)}")

@app.post("/evaluate", response_model=EvaluationResult)
async def run_evaluation(request: EvaluationRequest, background_tasks: BackgroundTasks, app: Dict = Depends(require_app_access("RAG_EVAL"))):
    background_tasks.add_task(_cleanup_cache_internal)
    _validate_weights(request.alpha, request.beta, request.gamma)
    _validate_thresholds({
        "faithfulness_threshold": request.faithfulness_threshold,
        "answer_relevancy_threshold": request.answer_relevancy_threshold,
        "answer_correctness_threshold": request.answer_correctness_threshold,
        "context_recall_threshold": request.context_recall_threshold,
        "context_precision_threshold": request.context_precision_threshold,
        "rqs_threshold": request.rqs_threshold,
    })

    first_case = request.dataset[0]
    bot_ids = list(first_case.bot_responses.keys())
    if not bot_ids:
        raise HTTPException(status_code=400, detail="Each test case must include at least one bot response.")
    for case in request.dataset:
        if set(case.bot_responses.keys()) != set(bot_ids):
            raise HTTPException(
                status_code=400,
                detail="All test cases must include the same bot ids for consistent comparison.",
            )

    try:
        evaluator = RagEvaluator(
            alpha=request.alpha, 
            beta=request.beta, 
            gamma=request.gamma, 
            model_name=request.model,
            temperature=request.temperature,
            faithfulness_enabled=request.faithfulness_enabled,
            answer_relevancy_enabled=request.answer_relevancy_enabled,
            answer_correctness_enabled=request.answer_correctness_enabled,
            context_recall_enabled=request.context_recall_enabled,
            context_precision_enabled=request.context_precision_enabled,
            toxicity_enabled=request.toxicity_enabled,
        )
        results = await evaluator.run_multi_bot_evaluation(request.dataset)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except RuntimeError as exc:
        logger.exception("Evaluation pipeline failed")
        raise HTTPException(status_code=500, detail=str(exc))
    
    confusion = evaluator.compute_confusion_matrix(
        results["bot_metrics"],
        {
            "context_recall": request.context_recall_threshold,
            "answer_correctness": request.answer_correctness_threshold,
            "faithfulness": request.faithfulness_threshold,
            "answer_relevancy": request.answer_relevancy_threshold,
            "context_precision": request.context_precision_threshold,
            "rqs": request.rqs_threshold,
        },
    )

    eval_id = str(uuid.uuid4())
    result = EvaluationResult(
        id=eval_id,
        name=request.name,
        timestamp=datetime.now(timezone.utc),
        test_cases=request.dataset,
        bot_metrics=results["bot_metrics"],
        summaries=results["summaries"],
        leaderboard=results["leaderboard"],
        winner=results["winner"],
        confusion_matrix=confusion,
        config={
            "model": request.model,
            "alpha": request.alpha,
            "beta": request.beta,
            "gamma": request.gamma,
            "temperature": request.temperature,
            "faithfulnessEnabled": request.faithfulness_enabled,
            "answerRelevancyEnabled": request.answer_relevancy_enabled,
            "answerCorrectnessEnabled": request.answer_correctness_enabled,
            "contextRecallEnabled": request.context_recall_enabled,
            "contextPrecisionEnabled": request.context_precision_enabled,
            "toxicityEnabled": request.toxicity_enabled,
            "faithfulnessThreshold": request.faithfulness_threshold,
            "answerRelevancyThreshold": request.answer_relevancy_threshold,
            "answerCorrectnessThreshold": request.answer_correctness_threshold,
            "contextRecallThreshold": request.context_recall_threshold,
            "contextPrecisionThreshold": request.context_precision_threshold,
            "rqsThreshold": request.rqs_threshold,
        },
    )

    # Sanitize for JSON compliance
    sanitized_result_data = sanitize_floats(result.model_dump())
    sanitized_result = EvaluationResult(**sanitized_result_data)

    save_to_db(sanitized_result, app_id=app["app_id"])
    return sanitized_result


@app.post("/recommendation", response_model=RecommendationResponse)
async def generate_recommendation(request: RecommendationRequest, app: Dict = Depends(require_app_access("RAG_EVAL"))):
    try:
        def score_gap(metric_key: str):
            score = float(request.scores.get(metric_key, 0.0))
            threshold = float(request.thresholds.get(metric_key, 0.0))
            return round(score - threshold, 4)

        gaps = {
            "faithfulness": score_gap("faithfulness"),
            "answer_relevancy": score_gap("answer_relevancy"),
            "answer_correctness": score_gap("answer_correctness"),
            "context_recall": score_gap("context_recall"),
            "context_precision": score_gap("context_precision"),
            "toxicity": score_gap("toxicity"),
            "rqs": score_gap("rqs"),
        }
        failing = [k for k, v in gaps.items() if (v > 0 if k == "toxicity" else v < 0)]
        if not failing:
            return RecommendationResponse(
                recommendation="No recommendation needed: all scored metrics meet configured thresholds."
            )

        max_field = 1000
        safe_query = str(request.query)[:max_field]
        safe_answer = str(request.answer)[:max_field]
        safe_gt = str(request.ground_truth or "N/A")[:max_field]
        safe_ctx = str(request.context or "N/A")[:max_field]

        prompt = (
            get_recommendation_prompt_template()
            .replace("{{QUESTION}}", safe_query)
            .replace("{{ANSWER}}", safe_answer)
            .replace("{{GROUND_TRUTH}}", safe_gt)
            .replace("{{CONTEXT}}", safe_ctx)
            .replace("{{SCORES}}", json.dumps(request.scores, indent=2))
            .replace("{{THRESHOLDS}}", json.dumps(request.thresholds, indent=2))
            .replace("{{GAPS}}", json.dumps(gaps, indent=2))
            .replace("{{FAILING}}", json.dumps(failing))
        )

        try:
            rec_timeout = float(os.getenv("EVAL_LLM_TIMEOUT_SECONDS", "120")) or None
        except (TypeError, ValueError):
            rec_timeout = 120.0
        try:
            llm_response = await asyncio.wait_for(
                asyncio.to_thread(get_recommendation_llm().invoke, prompt),
                timeout=rec_timeout,
            )
        except asyncio.TimeoutError:
            raise HTTPException(status_code=504, detail="Recommendation LLM call timed out. Please retry.")

        recommendation = (llm_response.content or "").strip()
        if not recommendation:
            recommendation = "Review retrieval evidence and improve grounding for unsupported claims before answer generation."
        return RecommendationResponse(recommendation=recommendation)
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("Recommendation generation failed")
        raise HTTPException(status_code=500, detail=f"Recommendation generation failed: {str(e)}")

@app.get("/evaluations", response_model=List[EvaluationSummary])
async def get_all_evaluations(app: Dict = Depends(require_app_access("RAG_EVAL"))):
    db = SessionLocal()
    try:
        records = (
            db.query(EvaluationRecord)
            .filter(EvaluationRecord.app_id == app["app_id"])
            .order_by(EvaluationRecord.timestamp.desc())
            .all()
        )
        return [
            EvaluationSummary(
                id=record.id,
                name=record.name,
                timestamp=record.timestamp,
                status="completed",
                summaries=sanitize_floats(record.summaries),
                leaderboard=sanitize_floats(record.leaderboard),
                winner=record.winner,
                total_test_cases=len(record.test_cases) if record.test_cases else 0
            ) for record in records
        ]
    finally:
        db.close()

async def _cleanup_cache_internal():
    """Internal background cleanup: removes cache entries older than 30 days."""
    db = SessionLocal()
    from nexus_database import MetricCache
    from datetime import timedelta
    try:
        limit = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=30)
        deleted = db.query(MetricCache).filter(MetricCache.timestamp < limit).delete()
        db.commit()
        return deleted
    finally:
        db.close()


@app.delete("/cache/cleanup")
async def cleanup_cache(app: Dict = Depends(require_app_access("RAG_EVAL"))):
    deleted = await _cleanup_cache_internal()
    return {"status": "success", "deleted_records": deleted}

@app.get("/evaluations/{eval_id}")
async def get_evaluation(eval_id: str, app: Dict = Depends(require_app_access("RAG_EVAL"))):
    db = SessionLocal()
    try:
        record = (
            db.query(EvaluationRecord)
            .filter(EvaluationRecord.id == eval_id, EvaluationRecord.app_id == app["app_id"])
            .first()
        )
        if not record:
            raise HTTPException(status_code=404, detail="Evaluation not found")
        return EvaluationResult(
            id=record.id,
            name=record.name,
            timestamp=record.timestamp,
            test_cases=record.test_cases or [],
            bot_metrics=sanitize_floats(record.bot_metrics or {}),
            summaries=sanitize_floats(record.summaries or {}),
            leaderboard=sanitize_floats(record.leaderboard or []),
            winner=record.winner,
            config=record.config or {},
            confusion_matrix=sanitize_floats(record.confusion_matrix or {}),
        )
    finally:
        db.close()

@app.get("/rag/prompts")
async def get_rag_prompts(app: Dict = Depends(require_app_access("RAG_EVAL"))):
    """Get source-aligned RAG prompt templates."""
    prompts_dir = os.path.join(os.path.dirname(__file__), "prompts")
    deployment = resolve_deployment()
    prompts = []

    source_prompt_specs = [
        {
            "filename": "combined_metrics_batch_prompt.txt",
            "prompt_key": "combined_metrics_batch",
            "title": "Combined Metrics Batch Prompt",
            "description": "Batch LLM scoring rubric for answer_relevancy, answer_correctness, and toxicity.",
            "used_in": "RAG evaluator (source combined batch scoring path)",
            "response_format": "Strict JSON",
        },
        {
            "filename": "recommendation_prompt.txt",
            "prompt_key": "recommendation",
            "title": "Recommendation Prompt",
            "description": "Generates one concrete recommendation from metric gaps and evidence.",
            "used_in": "POST /recommendation",
            "response_format": "Plain text (2-4 sentences)",
        },
    ]

    for spec in source_prompt_specs:
        file_path = os.path.join(prompts_dir, spec["filename"])
        try:
            with open(file_path, "r", encoding="utf-8") as f:
                template_text = f.read()
            prompts.append({
                "prompt_key": spec["prompt_key"],
                "title": spec["title"],
                "description": spec["description"],
                "model": deployment,
                "temperature": 0.0,
                "max_tokens": 2000,
                "response_format": spec["response_format"],
                "used_in": spec["used_in"],
                "system_message": template_text,
                "user_message_template": "Template-driven prompt. Variables are embedded directly in the template.",
            })
        except Exception as e:
            logger.error("Failed to load prompt file %s: %s", file_path, e)

    prompts.sort(key=lambda x: x.get("prompt_key", ""))
    return prompts

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000, loop="asyncio")
