"""The Patreon campaigns, tiers, members, pledge events and posts this source
keeps.

Patreon API v2 follows JSON:API and returns no attributes unless explicitly
requested via ``fields[<type>]`` and ``include``. Monetary amounts are whole
numbers of minor units (cents for most currencies). Shipping addresses,
creator member notes, HTML post bodies, embed blobs and campaign thank-you
messages are not declared, so they never load.
"""

from dlt.common.data_types import TDataType

from analytics_ingestion.kit.rest import TableSpec
from analytics_ingestion.kit.schema import Fields

KEY = ("id",)

_TEXT: TDataType = "text"
_INT: TDataType = "bigint"
_BOOL: TDataType = "bool"
_TIME: TDataType = "timestamp"
_JSON: TDataType = "json"

CAMPAIGN_ATTRS: Fields = {
    "name": (_TEXT, "Campaign display name."),
    "vanity": (_TEXT, "Campaign vanity slug, if set."),
    "url": (_TEXT, "URL to access the campaign on patreon.com."),
    "pledge_url": (_TEXT, "Relative URL for the campaign pledge checkout flow."),
    "creation_name": (_TEXT, "What the creator is creating."),
    "pay_per_name": (_TEXT, "Billing unit label for per-creation campaigns."),
    "one_liner": (_TEXT, "Short tagline shown on the campaign page."),
    "currency": (_TEXT, "ISO 4217 currency code of the campaign."),
    "patron_count": (_INT, "Number of patrons having access to this campaign."),
    "is_monthly": (
        _BOOL,
        "Whether the campaign bills monthly (false for per-post billing).",
    ),
    "is_charged_immediately": (
        _BOOL,
        "Whether new patrons are charged immediately on pledge.",
    ),
    "is_nsfw": (_BOOL, "Whether the campaign is marked NSFW."),
    "is_eligible_for_live": (_BOOL, "Whether the campaign is eligible for live."),
    "has_rss": (_BOOL, "Whether RSS feeds are enabled."),
    "has_sent_rss_notify": (
        _BOOL,
        "Whether the one-time RSS notification email was sent.",
    ),
    "show_earnings": (_BOOL, "Whether total earnings are shown publicly."),
    "discord_server_id": (_TEXT, "Linked Discord server identifier, if any."),
    "created_at": (_TIME, "When the campaign creation process began, UTC."),
    "published_at": (_TIME, "When the campaign was most recently published, UTC."),
}

TIER_ATTRS: Fields = {
    "title": (_TEXT, "Tier display title."),
    "description": (_TEXT, "Tier display description."),
    "amount_cents": (_INT, "Tier price in currency minor units."),
    "patron_count": (_INT, "Number of patrons currently in this tier."),
    "post_count": (_INT, "Number of posts published to this tier."),
    "remaining": (_INT, "Remaining slots when user_limit is set."),
    "user_limit": (_INT, "Maximum patron capacity for this tier, if limited."),
    "published": (_BOOL, "Whether the tier is currently published."),
    "requires_shipping": (_BOOL, "Whether the tier requires a shipping address."),
    "url": (_TEXT, "URL associated with this tier."),
    "image_url": (_TEXT, "Image URL associated with this tier, if set."),
    "discord_role_ids": (
        _JSON,
        "Discord role identifiers granted by this tier, a JSON list.",
    ),
    "created_at": (_TIME, "When the tier was created, UTC."),
    "edited_at": (_TIME, "When the tier was last modified, UTC."),
    "published_at": (_TIME, "When the tier was last published, UTC."),
    "unpublished_at": (_TIME, "When the tier was unpublished, UTC."),
}

MEMBER_ATTRS: Fields = {
    "full_name": (_TEXT, "Full name of the member, if shared."),
    "email": (_TEXT, "Member email address, when shared and scoped."),
    "patron_status": (
        _TEXT,
        "Membership status: active_patron, declined_patron or former_patron.",
    ),
    "last_charge_status": (
        _TEXT,
        "Status of the most recent charge attempt (e.g. Paid, Declined, Refunded).",
    ),
    "pledge_cadence": (
        _TEXT,
        "Number of months between charges, as reported by Patreon.",
    ),
    "currently_entitled_amount_cents": (
        _INT,
        "Amount in campaign minor units the member is currently entitled to.",
    ),
    "will_pay_amount_cents": (
        _INT,
        "Amount in campaign minor units the member will pay next cycle.",
    ),
    "campaign_lifetime_support_cents": (
        _INT,
        "Total amount in campaign minor units ever paid to this campaign.",
    ),
    "is_free_trial": (_BOOL, "Whether the member is in a free trial period."),
    "is_gifted": (_BOOL, "Whether the membership comes from a free gift."),
    "last_charge_date": (_TIME, "When the last charge was attempted, UTC."),
    "next_charge_date": (_TIME, "When the next charge is scheduled, UTC."),
    "pledge_relationship_start": (
        _TIME,
        "Start of the member's most recent pledge chain, UTC.",
    ),
}

PLEDGE_EVENT_ATTRS: Fields = {
    "type": (
        _TEXT,
        (
            "Event type: pledge_start, pledge_upgrade, pledge_downgrade, "
            "pledge_delete or subscription."
        ),
    ),
    "date": (_TIME, "When the pledge event occurred, UTC."),
    "amount_cents": (
        _INT,
        "Event amount in minor units of currency_code.",
    ),
    "currency_code": (_TEXT, "ISO 4217 currency code of the event."),
    "payment_status": (
        _TEXT,
        "Underlying payment status (e.g. Paid, Declined, Refunded, Fraud).",
    ),
    "pledge_payment_status": (
        _TEXT,
        "Pledge payment state: queued, pending, valid, declined, fraud or disabled.",
    ),
    "tier_id": (_TEXT, "Tier identifier associated with the pledge event."),
    "tier_title": (_TEXT, "Tier title associated with the pledge event."),
}

POST_ATTRS: Fields = {
    "title": (_TEXT, "Post title."),
    "url": (_TEXT, "URL to access the post on patreon.com."),
    "is_paid": (
        _BOOL,
        "Whether the post incurs a bill on a pay-per-post campaign.",
    ),
    "is_public": (_BOOL, "Whether the post is viewable by non-patrons."),
    "published_at": (_TIME, "When the post was most recently published, UTC."),
    "tiers": (
        _JSON,
        "Tier identifiers entitled to view this post, a JSON list.",
    ),
    "app_id": (_INT, "Platform app identifier, if any."),
    "app_status": (_TEXT, "Processing status of the post."),
    "embed_url": (_TEXT, "Embedded media URL, if any."),
}

CAMPAIGNS = TableSpec(
    name="campaigns",
    path="campaigns",
    selector="data",
    key=KEY,
    description=(
        "Patreon campaigns owned by the authorized creator, read in full "
        "and replaced by each load."
    ),
    fields={
        "id": (_TEXT, "Patreon campaign identity."),
        **CAMPAIGN_ATTRS,
    },
)

TIERS = TableSpec(
    name="tiers",
    path="campaigns",
    selector="included",
    key=KEY,
    description=(
        "Patreon membership tiers included with each campaign, read in full "
        "and replaced by each load."
    ),
    fields={
        "id": (_TEXT, "Patreon tier identity."),
        "campaign_id": (_TEXT, "Campaign that owns this tier."),
        **TIER_ATTRS,
    },
    required=("campaign_id",),
)

MEMBERS = TableSpec(
    name="members",
    path="campaigns/{campaign_id}/members",
    selector="data",
    key=KEY,
    description=(
        "Patreon campaign members with current entitlement and lifetime "
        "support, read in full and replaced by each load."
    ),
    fields={
        "id": (_TEXT, "Patreon member UUID."),
        "campaign_id": (_TEXT, "Campaign this membership belongs to."),
        "user_id": (_TEXT, "Patreon user identity of the member."),
        "currently_entitled_tier_ids": (
            _JSON,
            "Tier identifiers the member is currently entitled to, a JSON list.",
        ),
        **MEMBER_ATTRS,
    },
    required=("campaign_id",),
)

PLEDGE_EVENTS = TableSpec(
    name="pledge_events",
    path="campaigns/{campaign_id}/members",
    selector="included",
    key=KEY,
    description=(
        "Patreon member pledge history events sideloaded from campaign "
        "members, read in full and replaced by each load."
    ),
    fields={
        "id": (_TEXT, "Patreon pledge event identity."),
        "campaign_id": (_TEXT, "Campaign this pledge event belongs to."),
        "member_id": (_TEXT, "Member UUID this pledge event belongs to."),
        **PLEDGE_EVENT_ATTRS,
    },
    required=("campaign_id", "member_id"),
)

POSTS = TableSpec(
    name="posts",
    path="campaigns/{campaign_id}/posts",
    selector="data",
    key=KEY,
    description=(
        "Patreon posts published by each campaign, read in full and "
        "replaced by each load."
    ),
    fields={
        "id": (_TEXT, "Patreon post identity."),
        "campaign_id": (_TEXT, "Campaign that published this post."),
        **POST_ATTRS,
    },
    required=("campaign_id",),
)

SPECS = (CAMPAIGNS, TIERS, MEMBERS, PLEDGE_EVENTS, POSTS)
