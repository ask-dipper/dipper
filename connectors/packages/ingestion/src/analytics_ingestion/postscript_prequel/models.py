"""Projected vendor fields. Only the projected values participate in identity."""

from dataclasses import dataclass

from analytics_ingestion.kit.schema import Fields
from analytics_ingestion.kit.windowed import Table

PRIVATE = frozenset(
    [
        "phone_number",
        "email",
        "tags",
        "text",
        "media_url",
        "do_not_send_reason",
        "current_opt_in_source",
        "first_opt_in_source",
        "first_opt_in_source_detail",
        "type_name",
    ]
)


@dataclass(frozen=True)
class Model:
    name: str
    key: str
    fields: Fields

    @property
    def table(self) -> Table:
        return Table(
            self.name,
            (self.key, "_updated_at", "version_hash"),
            "delivery_day",
            f"Postscript {self.name} versions by ID, time and projection.",
        )

    @property
    def raw(self) -> Fields:
        return {
            **self.fields,
            "version_hash": ("text", "SHA-256 of canonical projected values."),
            "delivery_day": ("date", "UTC delivery partition of the copy read."),
        }


def _model(name: str, fields: Fields) -> Model:
    return Model(
        name,
        next(iter(fields)),
        {**fields, "_updated_at": ("timestamp", "Postscript row version time in UTC.")},
    )


MODELS = {
    model.name: model
    for model in (
        _model(
            "dim_messages",
            {
                "message_id": ("text", "Postscript message id."),
                "shop_id": ("bigint", "Postscript shop id."),
                "postscript_message_id": ("text", "Postscript postscript message id."),
                "direction": ("text", "Postscript direction."),
                "message_service": ("text", "Postscript message service."),
                "failed_at": ("timestamp", "Postscript failed at."),
                "failed": ("bool", "Postscript failed."),
                "type_id": ("bigint", "Postscript type id."),
                "type": ("text", "Postscript type."),
                "type_name": ("text", "Postscript type name (private; opt-in only)."),
                "text": ("text", "Postscript text (private; opt-in only)."),
                "media_url": ("text", "Postscript media url (private; opt-in only)."),
            },
        ),
        _model(
            "dim_subscribers",
            {
                "subscriber_id": ("text", "Postscript subscriber id."),
                "postscript_subscriber_id": (
                    "text",
                    "Postscript postscript subscriber id.",
                ),
                "raw_subscriber_id": ("bigint", "Postscript raw subscriber id."),
                "customer_id": ("bigint", "Postscript customer id."),
                "shop_id": ("bigint", "Postscript shop id."),
                "do_not_send": ("bool", "Postscript do not send."),
                "do_not_send_at": ("timestamp", "Postscript do not send at."),
                "do_not_send_reason": (
                    "text",
                    "Postscript do not send reason (private; opt-in only).",
                ),
                "is_international": ("bool", "Postscript is international."),
                "transactional_only": ("bool", "Postscript transactional only."),
                "current_opt_in_source": (
                    "text",
                    "Postscript current opt in source (private; opt-in only).",
                ),
                "first_opt_in_source": (
                    "text",
                    "Postscript first opt in source (private; opt-in only).",
                ),
                "first_opt_in_source_detail": (
                    "text",
                    "Postscript first opt in source detail (private; opt-in only).",
                ),
                "phone_number": (
                    "text",
                    "Postscript phone number (private; opt-in only).",
                ),
                "email": ("text", "Postscript email (private; opt-in only)."),
                "tags": ("text", "Postscript tags (private; opt-in only)."),
                "created_at": ("timestamp", "Postscript created at."),
            },
        ),
        _model(
            "fct_messages",
            {
                "message_id": ("text", "Postscript message id."),
                "direction": ("text", "Postscript direction."),
                "shop_id": ("bigint", "Postscript shop id."),
                "subscriber_id": ("text", "Postscript subscriber id."),
                "created_at": ("timestamp", "Postscript created at."),
            },
        ),
        _model(
            "fct_platform_actions",
            {
                "platform_action_id": ("text", "Postscript platform action id."),
                "platform_action_detail_id": (
                    "text",
                    "Postscript platform action detail id.",
                ),
                "action_type": ("text", "Postscript action type."),
                "subscriber_id": ("text", "Postscript subscriber id."),
                "message_id": ("text", "Postscript message id."),
                "shop_id": ("bigint", "Postscript shop id."),
                "action_performed_at": ("timestamp", "Postscript action performed at."),
            },
        ),
    )
}
