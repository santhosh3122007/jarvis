# Demo script

1. **Command:** `what's the time`
   **Expected:** A response such as `The time is 10:30 AM`.
   **Say:** "This exact request is handled by a deterministic rule, so it does not need an API."

2. **Command:** `set alarm for 6 am`
   **Expected:** `I understood the alarm time: 6 am.`
   **Say:** "The classifier identifies the alarm intent and regex extracts the time slot."

3. **Command:** `set an alarm`
   **Expected:** `What time should I set it for?`
   **Say:** "This demonstrates required-slot follow-up rather than guessing."

4. **Command:** `open YouTube`
   **Expected:** `I understood the app: YouTube.`
   **Say:** "The app name is extracted locally as a slot."

5. **Command:** `call Amma`
   **Expected:** `I understood the contact: Amma. Please confirm before placing the call.`
   **Say:** "This is intentionally confirmation-oriented; no phone action is automatically executed in this backend."

6. **Command:** `remember my name is Santhosh`
   **Expected:** `I’ll remember your name as Santhosh.`
   **Say:** "The recognized name is saved to local SQLite memory."

7. **Command:** `what's my name`
   **Expected:** `Your name is Santhosh.`
   **Say:** "The recall intent reads the saved name from SQLite."

8. **Command:** `take a note buy milk`
   **Expected:** `Note saved: buy milk`
   **Say:** "Regex extracts note text and it is persisted locally."

9. **Command:** `hello how are you`
   **Expected:** `Hello! How can I help?`
   **Say:** "A greeting can match the rule or classifier depending on the exact text."

10. **Command:** `quantum pogo banana syntax`
   **Expected:** Unknown fallback if LLM is off, or a provider-generated reply if LLM is enabled.
   **Say:** "This shows the confidence boundary and either the unknown log/fallback or optional Groq/Gemini routing."
