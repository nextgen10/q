from base.base_page import BasePage
from locators.tta.payment_creation_locators import PaymentCreationLocators
from playwright.sync_api import expect

class PaymentCreationPage(BasePage):
    def run_generated_flow(self, data: dict):
        self.navigate_to("https://www.testmuai.com/")
        self.click(PaymentCreationLocators.LOGIN_LINK)
        self.click(PaymentCreationLocators.EMAIL_ADDRESS_TEXTBOX)
        self.type_text(PaymentCreationLocators.EMAIL_ADDRESS_TEXTBOX, data.get("EMAIL_ADDRESS_TEXTBOX_DATA", [""] * 1)[0])
        self.press_key(PaymentCreationLocators.EMAIL_ADDRESS_TEXTBOX, "Tab")
        self.type_text(PaymentCreationLocators.PASSWORD_TEXTBOX, data.get("PASSWORD_TEXTBOX_DATA", [""] * 1)[0])
        self.verify_element_contains_text(PaymentCreationLocators.INTERNAL_ROLE_HEADING, "Log in to your account")
