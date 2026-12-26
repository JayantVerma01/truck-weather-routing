"""Route recommendation, in the order of preference given in the brief."""

from collections.abc import Sequence
from dataclasses import dataclass

from .risk import RiskLevel


@dataclass(frozen=True)
class RouteSummary:
    miles: float
    seconds: float
    miles_by_level: dict[RiskLevel, float]
    average_risk: float

    @property
    def ranking_key(self) -> tuple:
        """Lower is better.

        The brief ranks Severe, High, average risk, then time. No Travel comes
        first because it is worse than Severe. Rounding here only removes floating
        point noise, so it never hides a real difference.
        """
        return (
            round(self.miles_by_level[RiskLevel.NO_TRAVEL], 1),
            round(self.miles_by_level[RiskLevel.SEVERE], 1),
            round(self.miles_by_level[RiskLevel.HIGH], 1),
            round(self.average_risk, 6),
            self.seconds,
        )

    @property
    def passable(self) -> bool:
        return self.miles_by_level[RiskLevel.NO_TRAVEL] == 0


def summarize(spans: Sequence[tuple[float, RiskLevel]], seconds: float) -> RouteSummary:
    """Total up (miles, level) spans. Average risk is weighted by distance."""
    miles_by_level = dict.fromkeys(RiskLevel, 0.0)
    for miles, level in spans:
        miles_by_level[level] += miles
    total = sum(miles_by_level.values())
    weighted = sum(level * miles for level, miles in miles_by_level.items())
    return RouteSummary(
        miles=total,
        seconds=seconds,
        miles_by_level=miles_by_level,
        average_risk=weighted / total if total else 0.0,
    )


def explain(best: RouteSummary, others: Sequence[RouteSummary]) -> str:
    """Say why this route won, compared with simply taking the fastest one."""
    if not others:
        return "This is the only route available for the trip."

    fastest = min(others, key=lambda summary: summary.seconds)
    if best.seconds <= fastest.seconds:
        return "It is the fastest option, and no other route has less weather risk."

    advantages = (
        ("fewer No Travel miles", ".0f"),
        ("fewer Severe miles", ".0f"),
        ("fewer High miles", ".0f"),
        ("a lower average risk", ".2f"),
    )
    advantage, ours, theirs = next(
        (advantage, format(ours, digits), format(theirs, digits))
        for (advantage, digits), ours, theirs in zip(
            advantages, best.ranking_key, fastest.ranking_key, strict=False
        )
        if ours != theirs
    )
    # Very small differences look the same once rounded, so leave the numbers out.
    numbers = f" ({ours} against {theirs})" if ours != theirs else ""
    extra = duration_text(best.seconds - fastest.seconds)
    return f"It has {advantage} than the fastest route{numbers}, for {extra} more driving."


def duration_text(seconds: float) -> str:
    minutes = max(1, round(seconds / 60))
    hours, minutes = divmod(minutes, 60)
    if not hours:
        return f"{minutes} min"
    return f"{hours} hr {minutes} min" if minutes else f"{hours} hr"
