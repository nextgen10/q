'use client';
import { useState, useEffect } from 'react';
import { Box, Typography, Chip, Tooltip, alpha } from '@mui/material';
import { motion, useMotionValue, useTransform, animate } from 'framer-motion';
import {
  XCircle, Info, ChefHat, UtensilsCrossed, TrendingUp, TrendingDown,
  AlertTriangle, CheckCircle2,
} from 'lucide-react';
import type { EvaluationData, ConfusionMatrixEntry } from '../types/evaluation';

interface Props {
  data?: EvaluationData | null;
  themeMode: 'light' | 'dark';
}

const MotionBox = motion(Box);

const CELL = 200;
const COL_H = 52;
const ROW_W = 60;
const GAP = 4;
const AXIS_W = 28;
const AXIS_LABEL_H = 20;
const MATRIX_H = AXIS_LABEL_H + GAP + COL_H + GAP + 2 * CELL + GAP;

// UBS palette (red + neutral grayscale)
const UBS_RED = '#E00000';
const UBS_RED_DARK = '#FF3B30';
const UBS_GRAY_1 = '#6B7280';
const UBS_GRAY_2 = '#4B5563';
const UBS_GRAY_3 = '#9CA3AF';
const UBS_GRAY_4 = '#D1D5DB';

const Q = {
  TP: {
    label: 'True Positive', short: 'TP',
    action: 'Pipeline healthy end-to-end',
    analogy: 'Great waiter · great chef',
    icon: CheckCircle2,
    color: { light: UBS_RED, dark: UBS_RED_DARK },
    bg: {
      light: 'linear-gradient(145deg,rgba(224,0,0,0.16),rgba(224,0,0,0.06))',
      dark: 'linear-gradient(145deg,rgba(255,59,48,0.24),rgba(255,59,48,0.10))',
    },
    border: { light: 'rgba(224,0,0,0.36)', dark: 'rgba(255,59,48,0.42)' },
  },
  FN: {
    label: 'False Negative', short: 'FN',
    action: 'Fix LLM prompt or model',
    analogy: 'Great waiter · bad chef',
    icon: ChefHat,
    color: { light: UBS_GRAY_2, dark: UBS_GRAY_3 },
    bg: {
      light: 'linear-gradient(145deg,rgba(107,114,128,0.14),rgba(107,114,128,0.06))',
      dark: 'linear-gradient(145deg,rgba(156,163,175,0.22),rgba(156,163,175,0.10))',
    },
    border: { light: 'rgba(107,114,128,0.35)', dark: 'rgba(156,163,175,0.40)' },
  },
  FP: {
    label: 'False Positive', short: 'FP',
    action: 'Hallucination risk — fix retrieval',
    analogy: 'Bad waiter · somehow tasty',
    icon: AlertTriangle,
    color: { light: UBS_RED, dark: UBS_RED_DARK },
    bg: {
      light: 'linear-gradient(145deg,rgba(224,0,0,0.16),rgba(224,0,0,0.06))',
      dark: 'linear-gradient(145deg,rgba(255,59,48,0.24),rgba(255,59,48,0.10))',
    },
    border: { light: 'rgba(224,0,0,0.36)', dark: 'rgba(255,59,48,0.42)' },
  },
  TN: {
    label: 'True Negative', short: 'TN',
    action: 'Fix chunking or index',
    analogy: 'Bad waiter · bad chef',
    icon: UtensilsCrossed,
    color: { light: UBS_GRAY_1, dark: UBS_GRAY_3 },
    bg: {
      light: 'linear-gradient(145deg,rgba(107,114,128,0.14),rgba(107,114,128,0.06))',
      dark: 'linear-gradient(145deg,rgba(156,163,175,0.22),rgba(156,163,175,0.10))',
    },
    border: { light: 'rgba(107,114,128,0.35)', dark: 'rgba(156,163,175,0.40)' },
  },
} as const;

const METRICS = [
  { key: 'rqs', label: 'RQS', color: UBS_RED },
  { key: 'faithfulness', label: 'Faithfulness', color: UBS_GRAY_1 },
  { key: 'answer_correctness', label: 'Correctness', color: UBS_RED },
  { key: 'answer_relevancy', label: 'Relevancy', color: UBS_GRAY_2 },
  { key: 'context_recall', label: 'Ctx Recall', color: UBS_GRAY_3 },
  { key: 'context_precision', label: 'Ctx Precision', color: UBS_GRAY_4 },
];

const STAT_COLORS = [UBS_RED, UBS_GRAY_1, UBS_GRAY_2, UBS_GRAY_3];

const fmt = (v: number | undefined) => Number.isFinite(v) ? Number(v).toFixed(2) : '0.00';

function AnimatedCount({ target }: { target: number }) {
  const val = useMotionValue(0);
  const rounded = useTransform(val, v => Math.round(v));
  useEffect(() => {
    const c = animate(val, target, { duration: 0.9, ease: 'easeOut' });
    return c.stop;
  }, [target, val]);
  return <motion.span>{rounded}</motion.span>;
}

function QuadrantCell({
  q, count, pct, mode, delay,
}: {
  q: keyof typeof Q; count: number; pct: number; mode: 'light' | 'dark'; delay: number;
}) {
  const cfg = Q[q];
  const Icon = cfg.icon;
  const color = cfg.color[mode];

  return (
    <MotionBox
      initial={{ opacity: 0, scale: 0.92 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.35, delay, ease: [0.22, 1, 0.36, 1] }}
      whileHover={{ y: -3, transition: { duration: 0.18 } }}
      sx={{
        width: CELL, height: CELL, flexShrink: 0,
        background: cfg.bg[mode],
        border: `1.5px solid ${cfg.border[mode]}`,
        borderRadius: '14px',
        display: 'flex', flexDirection: 'column',
        p: '14px',
        position: 'relative', overflow: 'hidden',
        cursor: 'default',
        transition: 'box-shadow 0.2s',
        '&:hover': { boxShadow: `0 8px 24px ${alpha(color, 0.25)}` },
      }}
    >
      <Box sx={{ position: 'absolute', bottom: -14, right: -10, opacity: mode === 'dark' ? 0.09 : 0.07, pointerEvents: 'none' }}>
        <Icon size={80} />
      </Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: '4px', bgcolor: mode === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.07)', borderRadius: 99, px: '8px', py: '2px' }}>
          <Icon size={12} color={color} />
          <Typography sx={{ fontSize: '0.68rem', fontWeight: 900, color, letterSpacing: 0.8, textTransform: 'uppercase' }}>{cfg.short}</Typography>
        </Box>
        <Typography sx={{ fontSize: '0.72rem', fontWeight: 700, color, opacity: 0.85 }}>{pct}%</Typography>
      </Box>
      <Typography sx={{ fontSize: '3.6rem', fontWeight: 900, color, lineHeight: 1, letterSpacing: '-0.05em', my: 'auto', width: '100%', textAlign: 'center' }}>
        <AnimatedCount target={count} />
      </Typography>
      <Typography sx={{ fontSize: '0.8rem', fontWeight: 700, color, lineHeight: 1.25, textAlign: 'center', width: '100%' }}>{cfg.label}</Typography>
      <Typography sx={{ fontSize: '0.68rem', color, opacity: 0.6, mt: '2px', textAlign: 'center', width: '100%' }}>{cfg.action}</Typography>
    </MotionBox>
  );
}

function MetricRow({ label, rate, color, dark, delay }: { label: string; rate: number; color: string; dark: boolean; delay: number }) {
  const pct = Math.round(rate * 100);
  const barColor = pct >= 80 ? UBS_RED : pct >= 60 ? UBS_GRAY_2 : UBS_GRAY_1;
  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: '3px' }}>
        <Typography sx={{ fontSize: '0.62rem', color: 'text.secondary', fontWeight: 600 }}>{label}</Typography>
        <Typography sx={{ fontSize: '0.62rem', fontWeight: 900, color: barColor }}>{pct}%</Typography>
      </Box>
      <Box sx={{ height: 5, borderRadius: 99, bgcolor: dark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.07)', overflow: 'hidden' }}>
        <MotionBox initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.65, delay, ease: 'easeOut' }} sx={{ height: '100%', borderRadius: 99, bgcolor: barColor }} />
      </Box>
    </Box>
  );
}

export function ConfusionMatrixView({ data, themeMode }: Props) {
  const cm = data?.confusion_matrix;
  const rankedBots = (data?.leaderboard || [])
    .map(r => r.bot_id)
    .filter((b): b is string => typeof b === 'string')
    .filter(b => Boolean(cm?.[b]));
  const bots = cm ? (rankedBots.length > 0 ? rankedBots : Object.keys(cm)) : [];
  const [sel, setSel] = useState(0);
  useEffect(() => { setSel(0); }, [data?.id]);

  const dark = themeMode === 'dark';
  const mode = themeMode;

  if (!cm || bots.length === 0) {
    return (
      <Box sx={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 1.5 }}>
        <XCircle size={40} color={dark ? '#48484A' : '#C7C7CC'} />
        <Typography sx={{ color: 'text.secondary', fontWeight: 600, fontSize: '0.9rem' }}>
          No data — run an evaluation first.
        </Typography>
      </Box>
    );
  }

  const botId = bots[Math.min(sel, bots.length - 1)];
  const rawEntry = (cm?.[botId] || {}) as Partial<ConfusionMatrixEntry>;
  const e: ConfusionMatrixEntry = {
    matrix: {
      TP: Number(rawEntry.matrix?.TP || 0),
      FP: Number(rawEntry.matrix?.FP || 0),
      FN: Number(rawEntry.matrix?.FN || 0),
      TN: Number(rawEntry.matrix?.TN || 0),
    },
    precision: Number(rawEntry.precision || 0),
    recall: Number(rawEntry.recall || 0),
    f1: Number(rawEntry.f1 || 0),
    accuracy: Number(rawEntry.accuracy || 0),
    pass_rates: rawEntry.pass_rates || {},
    total_cases: Number(rawEntry.total_cases || 0),
    measured_cases: Number(rawEntry.measured_cases || 0),
    skipped_no_gt: Number(rawEntry.skipped_no_gt || 0),
    thresholds: {
      context_recall: Number(rawEntry.thresholds?.context_recall || 0),
      answer_correctness: Number(rawEntry.thresholds?.answer_correctness || 0),
    },
  };
  const total = e.matrix.TP + e.matrix.FP + e.matrix.FN + e.matrix.TN;
  const pct = (n: number) => total > 0 ? Math.round((n / total) * 100) : 0;

  const divider = dark ? 'rgba(84,84,88,0.55)' : 'rgba(60,60,67,0.12)';
  const cardBg = dark ? 'rgba(28,28,30,0.7)' : 'rgba(255,255,255,0.7)';
  const cardBorder = dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.07)';

  const statItems = [
    { label: 'Precision', value: fmt(e.precision), color: STAT_COLORS[0] },
    { label: 'Recall', value: fmt(e.recall), color: STAT_COLORS[1] },
    { label: 'F1 Score', value: fmt(e.f1), color: STAT_COLORS[2] },
    { label: 'Accuracy', value: fmt(e.accuracy), color: STAT_COLORS[3] },
  ];

  const axisStyle = (color: string) => ({
    bgcolor: dark ? alpha(color, 0.12) : alpha(color, 0.07),
    border: `1px solid ${dark ? alpha(color, 0.35) : alpha(color, 0.25)}`,
    borderRadius: '10px',
  });

  return (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden', px: 2, pt: 2, pb: 2, gap: 1.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0, gap: 1, flexWrap: 'wrap' }}>
        <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', alignItems: 'center' }}>
          <Typography sx={{ fontSize: '0.65rem', color: 'text.secondary', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', mr: 0.25 }}>
            Bot
          </Typography>
          {bots.map((bid, i) => {
            const isSelected = sel === i;
            return (
              <Chip
                key={bid}
                label={data?.winner === bid ? `🏆 ${bid}` : bid}
                onClick={() => setSel(i)}
                clickable
                size="small"
                variant={isSelected ? 'filled' : 'outlined'}
                sx={{
                  height: 26, fontWeight: 700, fontSize: '0.68rem',
                  bgcolor: isSelected ? UBS_RED : undefined,
                  color: isSelected ? '#fff' : 'text.secondary',
                  borderColor: isSelected ? UBS_RED : undefined,
                  '&:hover': { borderColor: UBS_RED, color: isSelected ? '#fff' : UBS_RED },
                }}
              />
            );
          })}
        </Box>

        <Box sx={{ display: 'flex', gap: 0.6, flexWrap: 'wrap', alignItems: 'center' }}>
          <Chip label={`${e.total_cases} cases`} size="small" sx={{ height: 24, fontSize: '0.62rem', fontWeight: 700, bgcolor: dark ? 'rgba(224,0,0,0.18)' : 'rgba(224,0,0,0.10)', color: UBS_RED }} />
          <Chip label={`${e.measured_cases} measured`} size="small" sx={{ height: 24, fontSize: '0.62rem' }} />
          <Chip label={`retrieval ≥ ${fmt(e.thresholds.context_recall)}`} size="small" variant="outlined" sx={{ height: 24, fontSize: '0.6rem' }} />
          <Chip label={`correctness ≥ ${fmt(e.thresholds.answer_correctness)}`} size="small" variant="outlined" sx={{ height: 24, fontSize: '0.6rem' }} />
          {e.skipped_no_gt > 0 && (
            <Tooltip title={`${e.skipped_no_gt} excluded — no ground truth`} arrow>
              <Chip icon={<Info size={10} />} label={`${e.skipped_no_gt} skipped`} size="small" color="warning" variant="outlined" sx={{ height: 24, fontSize: '0.6rem' }} />
            </Tooltip>
          )}
        </Box>
      </Box>

      <Box sx={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'auto 1fr 300px', gridTemplateRows: 'auto', gap: 2, alignItems: 'flex-start', mt: 3 }}>
        <Box sx={{ display: 'flex', alignItems: 'flex-start' }}>
          <Box sx={{ display: 'inline-flex', flexDirection: 'column', gap: `${GAP}px` }}>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: `${GAP}px`, pl: `${AXIS_W + GAP + ROW_W + GAP}px` }}>
              <Box sx={{ width: 2 * CELL + GAP, height: AXIS_LABEL_H, display: 'flex', alignItems: 'center' }}>
                <Typography sx={{ fontSize: '0.85rem', color: 'text.disabled', lineHeight: 1 }}>←</Typography>
                <Box sx={{ flex: 1, height: '1px', bgcolor: 'rgba(120,120,128,0.3)' }} />
                <Typography sx={{ fontSize: '0.7rem', fontWeight: 700, color: 'text.disabled', textTransform: 'uppercase', letterSpacing: '0.1em', mx: '10px', whiteSpace: 'nowrap' }}>Predicted</Typography>
                <Box sx={{ flex: 1, height: '1px', bgcolor: 'rgba(120,120,128,0.3)' }} />
                <Typography sx={{ fontSize: '0.85rem', color: 'text.disabled', lineHeight: 1 }}>→</Typography>
              </Box>
              <Box sx={{ display: 'flex', gap: `${GAP}px` }}>
                {([
                  { label: 'Answer Correct', sub: `correctness ≥ ${fmt(e.thresholds.answer_correctness)}`, color: UBS_RED, Icon: CheckCircle2 },
                  { label: 'Answer Wrong', sub: `correctness < ${fmt(e.thresholds.answer_correctness)}`, color: UBS_GRAY_2, Icon: XCircle },
                ] as const)
                  .map(({ label, sub, color, Icon }) => (
                    <Box key={label} sx={{ width: CELL, height: COL_H, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', ...axisStyle(color) }}>
                      <Icon size={13} color={color} />
                      <Box>
                        <Typography sx={{ fontSize: '0.75rem', fontWeight: 800, color, textTransform: 'uppercase', letterSpacing: 0.4, lineHeight: 1.2 }}>{label}</Typography>
                        <Typography sx={{ fontSize: '0.62rem', color: 'text.disabled', lineHeight: 1.2 }}>{sub}</Typography>
                      </Box>
                    </Box>
                  ))}
              </Box>
            </Box>
            <Box sx={{ display: 'flex', gap: `${GAP}px` }}>
              <Box sx={{ width: AXIS_W, height: 2 * CELL + GAP, flexShrink: 0, position: 'relative' }}>
                <Box sx={{ position: 'absolute', top: '50%', left: '50%', width: 2 * CELL + GAP, transform: 'translate(-50%, -50%) rotate(-90deg)', display: 'flex', alignItems: 'center' }}>
                  <Typography sx={{ fontSize: '0.85rem', color: 'text.disabled', lineHeight: 1 }}>←</Typography>
                  <Box sx={{ flex: 1, height: '1px', bgcolor: 'rgba(120,120,128,0.3)' }} />
                  <Typography sx={{ fontSize: '0.7rem', fontWeight: 700, color: 'text.disabled', textTransform: 'uppercase', letterSpacing: '0.1em', mx: '10px', whiteSpace: 'nowrap' }}>Actual</Typography>
                  <Box sx={{ flex: 1, height: '1px', bgcolor: 'rgba(120,120,128,0.3)' }} />
                  <Typography sx={{ fontSize: '0.85rem', color: 'text.disabled', lineHeight: 1 }}>→</Typography>
                </Box>
              </Box>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: `${GAP}px` }}>
                {([
                  { label: 'Good', sub: `recall ≥ ${fmt(e.thresholds.context_recall)}`, color: UBS_RED, Icon: TrendingUp, cells: [{ q: 'TP' as const, count: e.matrix.TP, delay: 0.05 }, { q: 'FN' as const, count: e.matrix.FN, delay: 0.1 }] },
                  { label: 'Poor', sub: `recall < ${fmt(e.thresholds.context_recall)}`, color: UBS_GRAY_2, Icon: TrendingDown, cells: [{ q: 'FP' as const, count: e.matrix.FP, delay: 0.15 }, { q: 'TN' as const, count: e.matrix.TN, delay: 0.2 }] },
                ] as const)
                  .map(({ label, sub, color, Icon, cells }) => (
                    <Box key={label} sx={{ display: 'flex', gap: `${GAP}px`, alignItems: 'center' }}>
                      <Box sx={{ width: ROW_W, height: CELL, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', ...axisStyle(color) }}>
                        <Box sx={{ transform: 'rotate(-90deg)', display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '6px' }}>
                          <Icon size={13} color={color} />
                          <Box>
                            <Typography sx={{ fontSize: '0.75rem', fontWeight: 800, color, textTransform: 'uppercase', letterSpacing: 0.4, lineHeight: 1.2, whiteSpace: 'nowrap' }}>{label}</Typography>
                            <Typography sx={{ fontSize: '0.62rem', color: 'text.disabled', lineHeight: 1.2, whiteSpace: 'nowrap' }}>{sub}</Typography>
                          </Box>
                        </Box>
                      </Box>
                      {cells.map(({ q, count, delay }) => (
                        <QuadrantCell key={q} q={q} count={count} pct={pct(count)} mode={mode} delay={delay} />
                      ))}
                    </Box>
                  ))}
              </Box>
            </Box>
          </Box>
        </Box>

        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25, height: MATRIX_H, minHeight: 0 }}>
          <Box sx={{ bgcolor: cardBg, border: `1px solid ${cardBorder}`, borderRadius: '14px', p: 1.5, backdropFilter: 'blur(12px)' }}>
            <Typography sx={{ fontSize: '0.7rem', fontWeight: 700, color: 'text.disabled', textTransform: 'uppercase', letterSpacing: '0.1em', mb: 1 }}>Classification Stats</Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 0.75 }}>
              {statItems.map(({ label, value, color }) => (
                <Box key={label} sx={{ borderRadius: '10px', py: '12px', px: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', bgcolor: dark ? alpha(color, 0.12) : alpha(color, 0.07), border: `1px solid ${dark ? alpha(color, 0.28) : alpha(color, 0.18)}` }}>
                  <Typography sx={{ fontSize: '1.4rem', fontWeight: 900, color, lineHeight: 1, letterSpacing: '-0.03em' }}>{value}</Typography>
                  <Typography sx={{ fontSize: '0.52rem', color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.07em', mt: 0.5 }}>{label}</Typography>
                </Box>
              ))}
            </Box>
          </Box>

          <Box sx={{ bgcolor: cardBg, border: `1px solid ${cardBorder}`, borderRadius: '14px', p: 1.5, backdropFilter: 'blur(12px)', flex: 1, minHeight: 0 }}>
            <Typography sx={{ fontSize: '0.7rem', fontWeight: 700, color: 'text.disabled', textTransform: 'uppercase', letterSpacing: '0.1em', mb: 1 }}>Pass Rate by Metric</Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {METRICS.map(({ key, label, color }, i) => (
                <MetricRow key={key} label={label} rate={e.pass_rates[key] ?? 0} color={color} dark={dark} delay={0.1 + i * 0.04} />
              ))}
            </Box>
            <Box sx={{ display: 'flex', gap: 1.5, mt: 1.25, pt: 1, borderTop: `1px solid ${divider}` }}>
              {[{ c: UBS_RED, l: '≥ 80%' }, { c: UBS_GRAY_2, l: '60–79%' }, { c: UBS_GRAY_1, l: '< 60%' }].map(({ c, l }) => (
                <Box key={l} sx={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <Box sx={{ width: 7, height: 7, borderRadius: 99, bgcolor: c, flexShrink: 0 }} />
                  <Typography sx={{ fontSize: '0.55rem', color: 'text.secondary' }}>{l}</Typography>
                </Box>
              ))}
            </Box>
          </Box>
        </Box>

        <Box sx={{ bgcolor: cardBg, border: `1px solid ${cardBorder}`, borderRadius: '14px', p: 2, backdropFilter: 'blur(12px)', height: MATRIX_H, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <Typography sx={{ fontSize: '0.7rem', fontWeight: 700, color: UBS_RED, textTransform: 'uppercase', letterSpacing: '0.1em', mb: 0.5 }}>Restaurant Analogy</Typography>
          <Typography sx={{ fontSize: '0.72rem', color: 'text.secondary', lineHeight: 1.55, mb: 1.5 }}>
            Think of RAG as a restaurant:{' '}
            <b style={{ color: dark ? 'rgba(235,235,245,0.85)' : 'rgba(60,60,67,0.85)' }}>the waiter</b> fetches the right
            context (retrieval), and <b style={{ color: dark ? 'rgba(235,235,245,0.85)' : 'rgba(60,60,67,0.85)' }}>the chef</b>{' '}
            turns it into a great answer (LLM generation). Each quadrant tells you which role failed.
          </Typography>
          <Box sx={{ height: '1px', bgcolor: divider, mb: 1.5 }} />
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25, flex: 1 }}>
            {(Object.keys(Q) as Array<keyof typeof Q>).map((k) => {
              const cfg = Q[k];
              const Icon = cfg.icon;
              const color = cfg.color[mode];
              return (
                <Box key={k} sx={{ display: 'flex', gap: '12px', alignItems: 'flex-start', flex: 1, p: 1.25, borderRadius: '10px', bgcolor: dark ? alpha(color, 0.07) : alpha(color, 0.04), border: `1px solid ${dark ? alpha(color, 0.18) : alpha(color, 0.12)}` }}>
                  <Box sx={{ width: 30, height: 30, borderRadius: '9px', flexShrink: 0, bgcolor: dark ? alpha(color, 0.22) : alpha(color, 0.13), border: `1px solid ${dark ? alpha(color, 0.35) : alpha(color, 0.25)}`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon size={15} color={color} />
                  </Box>
                  <Box sx={{ flex: 1 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: '6px', mb: '3px' }}>
                      <Typography sx={{ fontSize: '0.7rem', fontWeight: 800, color, letterSpacing: '-0.01em' }}>{cfg.short}</Typography>
                      <Typography sx={{ fontSize: '0.62rem', fontWeight: 600, color: 'text.secondary' }}>{cfg.label}</Typography>
                    </Box>
                    <Typography sx={{ fontSize: '0.65rem', fontWeight: 600, color, opacity: 0.9, lineHeight: 1.35, mb: '3px' }}>"{cfg.analogy}"</Typography>
                    <Typography sx={{ fontSize: '0.6rem', color: 'text.secondary', lineHeight: 1.4 }}>→ {cfg.action}</Typography>
                  </Box>
                </Box>
              );
            })}
          </Box>
        </Box>
      </Box>
    </Box>
  );
}

export default ConfusionMatrixView;
