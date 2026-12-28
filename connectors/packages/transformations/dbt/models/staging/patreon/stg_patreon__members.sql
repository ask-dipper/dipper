-- One row per Patreon campaign member, with amounts in the campaign currency.
with members as (
    select * from {{ source('patreon', 'members') }}
),

campaigns as (
    select
        id as campaign_id,
        upper(currency) as currency_code
    from {{ source('patreon', 'campaigns') }}
)

select
    members.id as member_id,
    members.campaign_id,
    members.user_id,
    members.currently_entitled_tier_ids,
    members.full_name,
    members.email,
    members.patron_status,
    members.last_charge_status,
    members.pledge_cadence,
    campaigns.currency_code,
    {{ minor_units_amount(
        'members.currently_entitled_amount_cents', 'campaigns.currency_code'
    ) }} as currently_entitled_amount,
    {{ minor_units_amount(
        'members.will_pay_amount_cents', 'campaigns.currency_code'
    ) }} as will_pay_amount,
    {{ minor_units_amount(
        'members.campaign_lifetime_support_cents', 'campaigns.currency_code'
    ) }} as campaign_lifetime_support_amount,
    members.is_free_trial,
    members.is_gifted,
    {{ utc_timestamp('members.last_charge_date') }} as last_charged_at,
    {{ utc_timestamp('members.next_charge_date') }} as next_charge_at,
    {{ utc_timestamp('members.pledge_relationship_start') }}
        as pledge_relationship_started_at
from members
left join campaigns on members.campaign_id = campaigns.campaign_id
