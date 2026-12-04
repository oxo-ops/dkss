"""Checklist Notifications responsibilities; routes are registered by the application factory."""
from datetime import datetime
import re

from . import checklist_common as _dkss_checklist_common, models as _dkss_models, notifications_delivery as _dkss_notifications_delivery, serialization as _dkss_serialization
from .checklist_notify_identity import resolved_notify_users


def get_vehicle_checklist_notify_users(
    company_code,
    checklist_id,
    vehicle_record_id
):
    return [user.username for user in resolved_notify_users(company_code, checklist_id, vehicle_record_id)]


def get_vehicle_checklist_notify_display_names(company_code, checklist_id, vehicle_record_id):
    """Presentation only: use the same identity-verified recipients as delivery."""
    return {
        user.username: ((user.last_name or "") + (user.first_name or "")).strip() or user.username
        for user in resolved_notify_users(company_code, checklist_id, vehicle_record_id)
    }



def _annual_notice_matches_day(message, created_at, local_now):
    # The scoped link already fixes the vehicle, checklist, year and month.
    label = re.search(r" 対象日：(\d{1,2})月(\d{1,2})日$", message or "")
    if label:
        return (int(label[1]), int(label[2])) == (local_now.month, local_now.day)

    # Pre-label notices: match the inbox convention for offset-aware and
    # historical timezone-less timestamps. Unknown dates cannot prove a match.
    try:
        stamp = datetime.fromisoformat(str(created_at).replace("Z", "+00:00"))
    except ValueError:
        return False
    if stamp.tzinfo is not None:
        stamp = stamp.astimezone(local_now.tzinfo)
    return stamp.date() == local_now.date()


def send_vehicle_checklist_reminders(company_code):
    checklists = _dkss_models.Checklist.query.filter_by(
        company_code=company_code,
        target="車両管理",
        reminder_enabled=True,
        active=True
    ).all()

    for checklist in checklists:

        # 今回は日次点検のみ対象
        if (
            checklist.frequency_unit != "day"
            or str(checklist.frequency_value or "1") != "1"
        ):
            continue

        reminder_time = (
            checklist.reminder_time
            or "08:00"
        )

        vehicles = _dkss_models.Vehicle.query.filter_by(
            company_code=company_code,
            deleted=False
        ).all()

        for vehicle in vehicles:

            for target_user in resolved_notify_users(company_code, checklist.id, vehicle.id):
                target_username = target_user.username

                local_now = _dkss_checklist_common.get_user_local_now(
                    company_code,
                    target_username
                )

                current_time = local_now.strftime(
                    "%H:%M"
                )

                if current_time < reminder_time:
                    continue

                local_date = local_now.date()

                if _dkss_checklist_common.is_vehicle_checklist_completed_on_date(
                    company_code,
                    checklist.id,
                    vehicle.id,
                    local_date
                ):
                    continue

                reminder_date = (
                    local_date.strftime("%Y-%m-%d")
                )

                title = _dkss_checklist_common.VEHICLE_REMINDER_TITLE

                if checklist.frequency_unit == "year":
                    active_day = str(local_date.year)
                elif checklist.display_type == "month":
                    active_day = str(local_date.day).zfill(2)
                else:
                    active_day = str(local_date.month).zfill(2)

                link = (
                    f"/vehicle/checklists/{checklist.id}"
                    f"?vehicle_record_id={vehicle.id}"
                    f"&year={local_date.year}"
                    f"&month={str(local_date.month).zfill(2)}"
                    f"&active_day={active_day}"
                )

                # 同じ人・車両・現地日付では1回だけ
                matching = _dkss_models.Notification.query.filter_by(
                    company_code=company_code,
                    owner_identity=target_user.account_identity,
                    link=link
                ).filter(_dkss_models.Notification.title.in_(
                    _dkss_checklist_common.VEHICLE_REMINDER_TITLES
                ))

                if checklist.display_type == "year":
                    notice = _dkss_models.Notification
                    already_sent = any(
                        _annual_notice_matches_day(message, created_at, local_now)
                        for message, created_at in matching.with_entities(notice.message, notice.created_at)
                    )
                else:
                    already_sent = matching.first() is not None

                if already_sent:
                    continue

                date_note = ""
                if checklist.display_type == "year":
                    date_note = f" 対象日：{local_date.month}月{local_date.day}日"

                _dkss_notifications_delivery.add_notification(
                    (
                        f"{target_user.last_name or ''}"
                        f"{target_user.first_name or ''}"
                    ),
                    title,
                    (
                        f"{checklist.name}："
                        f"車両 {' '.join(value for value in [vehicle.plate_area or '', vehicle.plate_class or '', vehicle.plate_kana or '', vehicle.plate_number or ''] if value) or 'ナンバー未登録'} の"
                        f"本日の点検結果がまだ提出されていません。{date_note}"
                    ),
                    link,
                    company_code=company_code,
                    target_identity=target_user.account_identity,
                    target_username=target_username
                )
