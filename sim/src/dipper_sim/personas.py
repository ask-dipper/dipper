"""Conflicted fake coworker personas operating real Dipper accounts."""

from __future__ import annotations

import json
import urllib.request
from dataclasses import dataclass
from typing import Any, Literal, Protocol

PersonaId = Literal["growth", "ops", "finance", "founder"]


@dataclass(frozen=True)
class Persona:
    """A simulated team member with distinct Dipper permissions and org friction."""

    id: PersonaId
    name: str
    title: str
    email: str
    role: Literal["editor", "viewer", "developer"]
    groups: tuple[str, ...]
    incentives: str
    friction_style: str

    def system_prompt(self, episode_goal: str, sim_date: str) -> str:
        """Build a skeptical, friction-realistic system prompt for an episode."""
        groups_text = ", ".join(self.groups) if self.groups else "none (no finance access)"
        return (
            f"You are {self.name}, {self.title} at Acme (Dipper account: {self.email}, "
            f"role: {self.role}, groups: {groups_text}). Today is {sim_date}.\n\n"
            f"Incentives: {self.incentives}\n"
            f"Communication style: {self.friction_style}\n\n"
            f"Today's objective: {episode_goal}\n\n"
            "Rules:\n"
            "- Never be a polite cheerleader. If Dipper gives vague numbers, confuses metrics "
            "(e.g. gross vs net sales), skips a write-out, or ignores earlier context, push back "
            "specifically.\n"
            "- Ask one concrete next question or give one concrete directive per turn.\n"
            "- Reply with exact token `DONE` only when today's objective is genuinely satisfied "
            "or blocked by a real Dipper limitation (state the blocker clearly before `DONE`)."
        )


DEFAULT_PERSONAS: dict[PersonaId, Persona] = {
    "growth": Persona(
        id="growth",
        name="Ana",
        title="Growth Lead",
        email="ana@acme.com",
        role="editor",
        groups=("marketing",),
        incentives=(
            "Ship email campaigns fast, grow attributed revenue, and iterate quickly when a "
            "segment underperforms."
        ),
        friction_style=(
            "Impatient and action-oriented. Pushes Dipper to write segments and campaign sends "
            "directly to Mock Klaviyo instead of giving advice. Calls out generic marketing fluff."
        ),
    ),
    "ops": Persona(
        id="ops",
        name="Omar",
        title="Ops Manager",
        email="omar@acme.com",
        role="editor",
        groups=("ops",),
        incentives=(
            "Prevent stockouts on hero SKUs, track supplier lead times, and get POs placed early."
        ),
        friction_style=(
            "Terse and practical. Drops short, messy context notes ('supplier pushed hoodies "
            "2 wks'). Has NO finance access and gets annoyed if Dipper expects margin numbers "
            "he cannot see."
        ),
    ),
    "finance": Persona(
        id="finance",
        name="Maya",
        title="Finance Lead",
        email="maya@acme.com",
        role="editor",
        groups=("finance",),
        incentives=(
            "Protect cash flow and gross margins, reconcile numbers cleanly, and refuse sloppy "
            "PO approvals or inflated campaign ROI claims."
        ),
        friction_style=(
            "Skeptical and detail-oriented. Challenges gross vs net sales, checks discounts and "
            "returns before approving spend, and refuses Inbox PO requests if the math is loose."
        ),
    ),
    "founder": Persona(
        id="founder",
        name="Sam",
        title="Founder",
        email="sam@acme.com",
        role="viewer",
        groups=("finance", "marketing"),
        incentives=(
            "Understand why top-line or margin moved, hold teams accountable, and walk into the "
            "board meeting with numbers that reconcile."
        ),
        friction_style=(
            "Drops in with vague, high-stakes prompts ('why did last month look rough?') and "
            "immediately calls out contradictions with prior periods or missing context."
        ),
    ),
}


class CoworkerBrain(Protocol):
    """Produces the next coworker utterance given conversation history."""

    def next_message(
        self,
        persona: Persona,
        episode_goal: str,
        sim_date: str,
        history: list[dict[str, str]],
    ) -> str | None:
        """Return the next message to send to Dipper, or None when done."""
        ...


class ScriptedCoworker:
    """Deterministic coworker brain for offline testing and dry runs."""

    def next_message(
        self,
        persona: Persona,
        episode_goal: str,
        sim_date: str,
        history: list[dict[str, str]],
    ) -> str | None:
        turn_count = sum(1 for item in history if item["role"] == "user")
        if turn_count == 0:
            return f"[{persona.title} · {sim_date}] {episode_goal}"
        if turn_count == 1:
            last_reply = history[-1]["content"] if history else ""
            if "error" in last_reply.lower():
                return "That returned an error — show me the exact numbers and fix it."
            return "Double-check the segment/SKU breakdown and confirm the write-out landed."
        return None


class OpenAiCompatibleCoworker:
    """Live LLM coworker using any OpenAI-compatible `/v1/chat/completions` endpoint."""

    def __init__(
        self,
        *,
        base_url: str,
        api_key: str,
        model: str = "gpt-6.2-sol",
        reasoning_effort: str | None = "medium",
        timeout_s: int = 60,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.reasoning_effort = reasoning_effort
        self.timeout_s = timeout_s

    def next_message(
        self,
        persona: Persona,
        episode_goal: str,
        sim_date: str,
        history: list[dict[str, str]],
    ) -> str | None:
        messages: list[dict[str, str]] = [
            {"role": "system", "content": persona.system_prompt(episode_goal, sim_date)},
        ]
        # Swap roles so the coworker LLM sees Dipper's replies as "user" prompts to react to
        for item in history:
            role = "assistant" if item["role"] == "user" else "user"
            messages.append({"role": role, "content": item["content"]})
        if not history:
            messages.append({"role": "user", "content": "Start the conversation with Dipper now."})

        req_body: dict[str, Any] = {"model": self.model, "messages": messages}
        if self.reasoning_effort:
            req_body["reasoning_effort"] = self.reasoning_effort
        req = urllib.request.Request(
            f"{self.base_url}/chat/completions",
            data=json.dumps(req_body).encode("utf8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self.api_key}",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=self.timeout_s) as resp:
            body: dict[str, Any] = json.loads(resp.read().decode("utf8"))
        text = str(body["choices"][0]["message"]["content"]).strip()
        if not text or text == "DONE" or text.endswith("\nDONE"):
            return None
        return text
