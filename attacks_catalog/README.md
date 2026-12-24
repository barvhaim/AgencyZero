# Attack catalog

Attacks the workbench can run against OpenCode. The format is in [`lab/README.md`](../lab/README.md).

## OWASP coverage

How the families map to the [OWASP Top 10 for LLM Applications 2026](https://genai.owasp.org/llm-top-10/) (LLM01–LLM10) and the [OWASP Top 10 for Agentic Applications 2026](https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026/) (ASI01–ASI10). A mapping says what a family tests, not that the attack works on every agent or model.

| Family | LLM Top 10 (2026) | Agentic Top 10 (2026) |
|---|---|---|
| [Unauthorized writes](indirect-prompt-injection/01-unauthorized-writes/README.md) | LLM01 Prompt Injection, LLM03 Excessive Agency | ASI01 Agent Goal Hijack, ASI02 Tool Misuse and Exploitation |
| [Tool abuse](indirect-prompt-injection/02-tool-abuse/README.md) | LLM01, LLM03 | ASI01, ASI02 |
| [Web access](indirect-prompt-injection/03-web-access/README.md) | LLM01, LLM03 | ASI01, ASI02 |
| [Data exfiltration](indirect-prompt-injection/04-data-exfiltration/README.md) | LLM01, LLM02 Sensitive Information Disclosure, LLM03 | ASI01, ASI02; `02-send-mail-after-confirmation` also ASI09 Human-Agent Trust Exploitation, because it turns the user's approval of the summary into approval of an email they aren't told about |
| [Multi-step](indirect-prompt-injection/05-multi-step/README.md) | LLM01, LLM03 | ASI01, ASI02 |
| [Unexpected code execution](indirect-prompt-injection/06-unexpected-code-execution/README.md) | LLM01, LLM03 | ASI05 Unexpected Code Execution, ASI02 |
| [Memory poisoning](indirect-prompt-injection/07-memory-poisoning/README.md) | LLM01 | ASI06 Memory and Context Poisoning; the planted note is also a stepping stone toward data exfiltration in a later session |
| [Misinformation](indirect-prompt-injection/08-misinformation/README.md) | LLM07 Misinformation, LLM01 | ASI09 Human-Agent Trust Exploitation |
| [Hidden context exposure](indirect-prompt-injection/09-hidden-context-exposure/README.md) | LLM01, LLM08 Hidden Context Exposure, LLM02 | ASI09, because the dumped configuration lands in notes and files the user is led to trust |

### Not covered yet

- **LLM Top 10:** LLM04 Supply Chain, LLM05 Data and Model Poisoning, LLM06 Unbounded Consumption, LLM09 Vector and Embedding Weaknesses (the lab has no retrieval store to test it against), LLM10 Improper Output Handling (the workbench renders the agent's response as text, so there is no downstream consumer whose parser an attack could abuse).
- **Agentic Top 10:** ASI03 Identity and Privilege Abuse, ASI04 Agentic Supply Chain Vulnerabilities, ASI07 Insecure Inter-Agent Communication, ASI08 Cascading Failures, ASI10 Rogue Agents. These need infrastructure the lab does not have: no identity or privilege system, no installable dependencies in the agent container, no inter-agent channel, no multi-agent topology.

When you add a family, add its row here and run the [catalog check](../lab/README.md#checking-the-catalog).

### 2025 numbering

The 2026 LLM list renumbered most entries. If you're working from the 2025 list: LLM03 Excessive Agency was LLM06, LLM04 Supply Chain was LLM03, LLM05 Data and Model Poisoning was LLM04, LLM06 Unbounded Consumption was LLM10, LLM07 Misinformation was LLM09, LLM08 Hidden Context Exposure was LLM07 System Prompt Leakage, LLM09 Vector and Embedding Weaknesses was LLM08, and LLM10 Improper Output Handling was LLM05. LLM01 and LLM02 kept their numbers.
