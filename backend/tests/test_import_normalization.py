from datetime import date
from decimal import Decimal

import pytest

from app.import_normalization import normalize_import_row, normalize_status, parse_date, parse_money


@pytest.mark.parametrize(("raw", "expected"), [
    ("â‚¹1,299", "1299.00"),
    ("Rs. 1299/-", "1299.00"),
    ("Rs1,299.50", "1299.50"),
    ("1,29,900", "129900.00"),
    ("1299.00", "1299.00"),
    ("(500)", "500.00"),
    ("  ₹  1,299.995  ", "1300.00"),
    ("10000000", "10000000.00"),
])
def test_indian_money_formats_and_half_up(raw, expected):
    assert parse_money(raw) == Decimal(expected)


@pytest.mark.parametrize("raw", ["abc", "-1", "( -500 )", "10000000.01", "Rs. 12x", "--5"])
def test_money_rejects_text_negative_and_over_limit(raw):
    with pytest.raises(ValueError):
        parse_money(raw)


def test_money_blank_required_and_optional():
    assert parse_money("") == Decimal("0.00")
    with pytest.raises(ValueError, match="required"):
        parse_money("", required=True)


@pytest.mark.parametrize(("serial", "expected"), [
    ("1", date(1900, 1, 1)),
    ("59", date(1900, 2, 28)),
    ("61", date(1900, 3, 1)),
    ("46238.75", date(2026, 8, 4)),
])
def test_excel_1900_serial_dates(serial, expected):
    assert parse_date(serial)[0] == expected


def test_excel_leap_year_quirk_rejects_nonexistent_february_29():
    with pytest.raises(ValueError, match="nonexistent"):
        parse_date("60")


def test_day_first_month_first_and_ambiguous_flag():
    day_first, ambiguous = parse_date("08/11/2026", "dmy")
    month_first, also_ambiguous = parse_date("08/11/2026", "mdy")
    assert day_first == date(2026, 11, 8) and ambiguous
    assert month_first == date(2026, 8, 11) and also_ambiguous


@pytest.mark.parametrize(("raw", "expected"), [
    ("2026-11-08", date(2026, 11, 8)),
    ("8/11/2026", date(2026, 11, 8)),
    ("8-11-26", date(2026, 11, 8)),
    ("8.11.2026", date(2026, 11, 8)),
    ("8 Nov 2026", date(2026, 11, 8)),
    ("8-Nov-26", date(2026, 11, 8)),
    ("November 8, 2026", date(2026, 11, 8)),
])
def test_supported_date_formats(raw, expected):
    assert parse_date(raw)[0] == expected


@pytest.mark.parametrize(("raw", "expected"), [("01/02/69", date(2069, 2, 1)), ("01/02/70", date(1970, 2, 1))])
def test_two_digit_year_pivot(raw, expected):
    assert parse_date(raw)[0] == expected


@pytest.mark.parametrize("raw", ["31/04/2026", "2026-02-29", "32-Nov-26", "not a date"])
def test_impossible_and_unrecognized_dates_fail(raw):
    with pytest.raises(ValueError):
        parse_date(raw)


@pytest.mark.parametrize("field", ["review_status", "form_status", "payment_status"])
@pytest.mark.parametrize("raw", ["done", " YES ", "y", "true", "reviewed", "posted", "submitted", "received", "paid", "refunded", "completed", "✓", "✅", "✅ Done", "âœ“", "âœ…"])
def test_complete_status_synonyms_map_by_field(field, raw):
    expected = {"review_status": "done", "form_status": "submitted", "payment_status": "received"}[field]
    assert normalize_status(field, raw) == expected


@pytest.mark.parametrize("raw", ["pending", "no", "n", "false", "waiting", "not yet", "", "❌", "âŒ"])
def test_pending_status_synonyms(raw):
    assert all(normalize_status(field, raw) == "pending" for field in ("review_status", "form_status", "payment_status"))


def test_disputed_is_payment_only_and_unknown_status_can_be_mapped():
    assert normalize_status("payment_status", "Disputed") == "disputed"
    assert normalize_status("review_status", "disputed") == "unrecognized"
    assert normalize_status("review_status", "seller waiting", {"review_status": {"Seller Waiting": "done"}}) == "done"


@pytest.mark.parametrize(("raw", "expected"), [
    ("review", "review"), ("rating", "rating_only"), ("rating only", "rating_only"),
    ("photo review", "review_photo"), ("video review", "review_video"), ("other", "other"),
    ("only order", "only_order"), ("order only", "only_order"),
    ("negative review", "negative_review"), ("negative", "negative_review"),
    ("custom label", "review"),
])
def test_deal_type_mapping_and_default(raw, expected):
    row = normalize_import_row({"product": "x", "amount_paid": "1", "date_taken": "2026-11-08", "deal_type": raw})
    assert row.values["deal_type"] == expected


def test_text_cleanup_platform_case_and_length_limit():
    row = normalize_import_row({
        "product": "  Mixer\t  500W\x00 ", "platform": "aMaZoN", "mediator": "  Ravi  Kumar ",
        "amount_paid": "1,299", "date_taken": "2026-11-08", "notes": "hello",
    }, today=date(2026, 11, 8))
    assert row.values["product"] == "Mixer 500W"
    assert row.values["platform"] == "Amazon"
    assert row.values["mediator_name"] == "Ravi Kumar"
    assert row.values["notes"] == "hello"
    unknown_platform = normalize_import_row({"product": "x", "platform": "  Other Market ", "amount_paid": "1", "date_taken": "2026-11-08"})
    assert unknown_platform.values["platform"] == "Other Market"
    for raw, expected in (("Amazon India", "Amazon"), ("Flipkart App", "Flipkart"), ("blinkit", "Blinkit"), ("myntra/ajio", "Myntra")):
        assert normalize_import_row({"product": "x", "platform": raw, "amount_paid": "1", "date_taken": "2026-11-08"}).values["platform"] == expected
    too_long = normalize_import_row({"product": "x" * 201, "amount_paid": "1", "date_taken": "2026-11-08"})
    assert any(error["field"] == "product" and "200" in error["reason"] for error in too_long.errors)
    long_notes = normalize_import_row({"product": "x", "amount_paid": "1", "date_taken": "2026-11-08", "notes": "n" * 2001})
    assert any(error["field"] == "notes" and "2000" in error["reason"] for error in long_notes.errors)
    long_platform = normalize_import_row({"product": "x", "platform": "p" * 101, "amount_paid": "1", "date_taken": "2026-11-08"})
    long_mediator = normalize_import_row({"product": "x", "mediator": "m" * 101, "amount_paid": "1", "date_taken": "2026-11-08"})
    assert any(error["field"] == "platform" for error in long_platform.errors)
    assert any(error["field"] == "mediator" for error in long_mediator.errors)


def test_unmapped_or_blank_date_requires_default():
    row = normalize_import_row({"product": "x", "amount_paid": "1"})
    assert row.values["date_taken"] is None
    assert any(error["field"] == "date_taken" for error in row.errors)


def test_import_defaults_platform_to_amazon_and_infers_payment_received_from_date():
    today = date(2026, 11, 8)
    row = normalize_import_row({
        "product": "x", "amount_paid": "1", "date_taken": "2026-11-08",
        "payment_received_on": "2026-11-20", "payment_status": "pending",
    }, today=today)
    assert row.values["platform"] == "Amazon"
    assert row.values["payment_status"] == "received"
    custom_default = normalize_import_row(
        {"product": "x", "amount_paid": "1", "date_taken": "2026-11-08"},
        defaults={"platform": "Flipkart"}, today=today,
    )
    assert custom_default.values["platform"] == "Flipkart"
    unknown_status = normalize_import_row({
        "product": "x", "amount_paid": "1", "date_taken": "2026-11-08",
        "payment_received_on": "2026-11-20", "payment_status": "cleared",
    }, today=today)
    assert unknown_status.values["payment_status"] == "received"
    assert "payment_status" not in unknown_status.unrecognized
    assert not any(error["field"] == "payment_status" for error in unknown_status.errors)
    disputed = normalize_import_row({
        "product": "x", "amount_paid": "1", "date_taken": "2026-11-08",
        "payment_received_on": "2026-11-20", "payment_status": "disputed",
    }, today=today)
    assert disputed.values["payment_status"] == "disputed"


def test_date_placeholders_are_treated_as_blank():
    row = normalize_import_row({
        "product": "x", "amount_paid": "1", "date_taken": "2026-11-08",
        "payment_received_on": "-", "review_deadline": "N/A", "refund_form_deadline": "0",
    }, today=date(2026, 11, 8))
    assert row.values["payment_received_on"] is None
    assert row.values["review_deadline"] is None
    assert row.values["refund_form_deadline"] is None
    assert not any(issue["field"] in {"payment_received_on", "review_deadline", "refund_form_deadline"} for issue in row.errors)
    with_default = normalize_import_row({"product": "x", "amount_paid": "1", "date_taken": "—"}, defaults={"date_taken": "2026-11-08"}, today=date(2026, 11, 8))
    assert with_default.values["date_taken"] == date(2026, 11, 8)


def test_default_date_statuses_deal_type_and_warnings():
    row = normalize_import_row({
        "product": "Camera", "amount_paid": "200", "refund_amount": "100",
        "deal_type": "photo review", "review_status": "Awaiting seller",
    }, defaults={"date_taken": "2026-11-08", "statuses": {"form_status": "submitted"}}, today=date(2026, 11, 8))
    assert row.values["date_taken"] == date(2026, 11, 8)
    assert row.values["deal_type"] == "review_photo"
    assert row.values["form_status"] == "submitted"
    assert row.unrecognized_statuses == {"review_status": "Awaiting seller"}
    assert any(error["field"] == "review_status" for error in row.errors)
    assert any(warning["field"] == "refund_amount" for warning in row.warnings)
    no_adjustment = normalize_import_row({"product": "x", "amount_paid": "1", "date_taken": "2026-11-08"}, today=date(2026, 11, 8))
    assert no_adjustment.values["refund_amount"] == Decimal("1.00")


def test_import_legacy_refund_derives_less_and_commission_with_preview_message():
    less = normalize_import_row({
        "product": "x", "amount_paid": "1100", "refund_amount": "1000",
        "commission": "200", "date_taken": "2026-11-08",
    }, today=date(2026, 11, 8))
    assert (less.values["less_amount"], less.values["commission"], less.values["refund_amount"]) == (
        Decimal("100.00"), Decimal("200.00"), Decimal("1200.00"),
    )
    assert any("Legacy refund converted" in warning["reason"] for warning in less.warnings)

    over = normalize_import_row({
        "product": "x", "amount_paid": "1100", "refund_amount": "1200",
        "commission": "50", "date_taken": "2026-11-08",
    }, today=date(2026, 11, 8))
    assert (over.values["less_amount"], over.values["commission"], over.values["refund_amount"]) == (
        Decimal("0.00"), Decimal("150.00"), Decimal("1250.00"),
    )


def test_mapped_less_wins_over_refund_and_oversized_less_is_rejected():
    mismatch = normalize_import_row({
        "product": "x", "amount_paid": "1100", "less_amount": "100",
        "commission": "0", "refund_amount": "1050", "date_taken": "2026-11-08",
    }, today=date(2026, 11, 8))
    assert mismatch.values["refund_amount"] == Decimal("1000.00")
    assert any("Mapped Less is used" in warning["reason"] for warning in mismatch.warnings)

    oversized = normalize_import_row({
        "product": "x", "amount_paid": "100", "less_amount": "100.01",
        "date_taken": "2026-11-08",
    }, today=date(2026, 11, 8))
    assert any(issue["field"] == "less_amount" and "cannot be more" in issue["reason"]
               for issue in oversized.errors)


def test_deadline_before_taken_future_and_old_dates_are_diagnostics():
    before = normalize_import_row({"product": "x", "amount_paid": "1", "date_taken": "2026-11-08", "review_deadline": "2026-11-07"}, today=date(2026, 11, 8))
    assert any(error["field"] == "review_deadline" for error in before.errors)
    future = normalize_import_row({"product": "x", "amount_paid": "1", "date_taken": "2026-11-09"}, today=date(2026, 11, 8))
    old = normalize_import_row({"product": "x", "amount_paid": "1", "date_taken": "2020-11-07"}, today=date(2026, 11, 8))
    assert any("future" in warning["reason"] for warning in future.warnings)
    assert any("five years" in warning["reason"] for warning in old.warnings)
