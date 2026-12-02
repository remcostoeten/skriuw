"""Writes the corpus from python-dateutil and zoneinfo, which share no code with
skriuw-recurrence. Cases whose answer the product decides are written by hand.
"""
import json
import datetime as dt
from pathlib import Path
from zoneinfo import ZoneInfo

from dateutil.rrule import rrulestr

HERE = Path(__file__).parent
UTC = dt.timezone.utc
NY = "America/New_York"
AMS = "Europe/Amsterdam"
SOURCE = "python-dateutil 2.9.0 and zoneinfo, 2026-12-01"


def wall(text):
    return dt.datetime.fromisoformat(text)


def to_utc(value, zone):
    """A gap moves forward by the gap and a fold takes the first instant."""
    return value.replace(tzinfo=ZoneInfo(zone), fold=0).astimezone(UTC)


def ms(value):
    return int(value.timestamp() * 1000)


def event_time(text, zone):
    if len(text) == 10:
        return {"kind": "date", "date": text}
    if zone is None:
        return {"kind": "floating", "local": text}
    if zone == "UTC":
        return {"kind": "utc", "local": text}
    return {"kind": "zoned", "local": text, "tz": zone}


def key_of(value, all_day):
    return value.date().isoformat() if all_day else value.isoformat()


def walls(start, rule, zone, all_day, stop):
    if rule is None:
        return [start]
    parts = dict(part.split("=") for part in rule.split(";"))
    until = parts.pop("UNTIL", None)
    count = int(parts.pop("COUNT", 0))
    out = [start]
    text = ";".join(f"{name}={value}" for name, value in parts.items())
    for value in rrulestr(text, dtstart=start):
        if value > stop or (count and len(out) >= count):
            break
        if value == start:
            continue
        if until:
            if until.endswith("Z"):
                limit = dt.datetime.strptime(until, "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC)
                past = value.date() > limit.date() if all_day else to_utc(value, zone) > limit
            elif len(until) == 8:
                past = value.date() > dt.datetime.strptime(until, "%Y%m%d").date()
            else:
                past = value > dt.datetime.strptime(until, "%Y%m%dT%H%M%S")
            if past:
                break
        out.append(value)
    return out


def case(name, start, rule, zone="UTC", window=None, viewer="UTC", rdates=(), exdates=(),
         minutes=60, days=1, source=SOURCE, verdict=None):
    all_day = len(start) == 10
    first = wall(start)
    length = dt.timedelta(days=days) if all_day else dt.timedelta(minutes=minutes)
    end = first + length
    if window is None:
        window = [(first - dt.timedelta(days=2)).date().isoformat(),
                  (first + dt.timedelta(days=365 * 6)).date().isoformat()]
    clock = viewer if all_day or zone is None else zone
    opens, closes = (to_utc(wall(day), viewer) for day in window)
    found = set(walls(first, rule, clock, all_day, wall(window[1]) + dt.timedelta(days=2)))
    for text in rdates:
        value = wall(text)
        found.add(value if len(text) > 10 or all_day else dt.datetime.combine(value, first.time()))
    for text in exdates:
        value = wall(text)
        found = {item for item in found
                 if (item.date() != value.date() if len(text) == 10 else item != value)}
    expect = []
    for value in sorted(found):
        starts, ends = to_utc(value, clock), to_utc(value + length, clock)
        if starts < closes and (ends > opens or (ends <= starts and starts >= opens)):
            expect.append({"key": key_of(value, all_day), "startUtc": ms(starts)})
    end_text = end.date().isoformat() if all_day else end.isoformat()
    return {"name": name, "start": event_time(start, zone), "end": event_time(end_text, zone),
            "rrule": rule, "rdates": list(rdates), "exdates": list(exdates),
            "window": window, "viewerZone": viewer, "expect": expect,
            "source": source, "verdict": verdict}


def write(name, cases):
    lines = ",\n".join("  " + json.dumps(item) for item in cases)
    (HERE / f"{name}.json").write_text(f"[\n{lines}\n]\n")
    print(f"{name}: {len(cases)}")


def rfc(name, start, rule, **options):
    return case(f"RFC 5545 3.8.5.3: {name}", start, rule, NY, **options)


S = "1997-09-02T09:00:00"
write("rfc5545", [
    rfc("daily for 10", S, "FREQ=DAILY;COUNT=10"),
    rfc("daily until", S, "FREQ=DAILY;UNTIL=19971224T000000Z"),
    rfc("every other day", S, "FREQ=DAILY;INTERVAL=2", window=["1997-09-01", "1997-12-04"]),
    rfc("every 10 days, 5 times", S, "FREQ=DAILY;INTERVAL=10;COUNT=5"),
    rfc("every day in January, yearly", "1998-01-01T09:00:00", "FREQ=YEARLY;UNTIL=20000131T140000Z;BYMONTH=1;BYDAY=SU,MO,TU,WE,TH,FR,SA"),
    rfc("every day in January, daily", "1998-01-01T09:00:00", "FREQ=DAILY;UNTIL=20000131T140000Z;BYMONTH=1"),
    rfc("weekly for 10", S, "FREQ=WEEKLY;COUNT=10"),
    rfc("weekly until", S, "FREQ=WEEKLY;UNTIL=19971224T000000Z"),
    rfc("every other week", S, "FREQ=WEEKLY;INTERVAL=2;WKST=SU", window=["1997-09-01", "1998-02-20"]),
    rfc("TU and TH for 5 weeks by until", S, "FREQ=WEEKLY;UNTIL=19971007T000000Z;WKST=SU;BYDAY=TU,TH"),
    rfc("TU and TH for 5 weeks by count", S, "FREQ=WEEKLY;COUNT=10;WKST=SU;BYDAY=TU,TH"),
    rfc("every other week MO WE FR", "1997-09-01T09:00:00", "FREQ=WEEKLY;INTERVAL=2;UNTIL=19971224T000000Z;WKST=SU;BYDAY=MO,WE,FR"),
    rfc("every other week TU TH for 8", S, "FREQ=WEEKLY;INTERVAL=2;COUNT=8;WKST=SU;BYDAY=TU,TH"),
    rfc("first Friday for 10", "1997-09-05T09:00:00", "FREQ=MONTHLY;COUNT=10;BYDAY=1FR"),
    rfc("first Friday until", "1997-09-05T09:00:00", "FREQ=MONTHLY;UNTIL=19971224T000000Z;BYDAY=1FR"),
    rfc("every other month first and last Sunday", "1997-09-07T09:00:00", "FREQ=MONTHLY;INTERVAL=2;COUNT=10;BYDAY=1SU,-1SU"),
    rfc("second to last Monday", "1997-09-22T09:00:00", "FREQ=MONTHLY;COUNT=6;BYDAY=-2MO"),
    rfc("third to last day", "1997-09-28T09:00:00", "FREQ=MONTHLY;BYMONTHDAY=-3", window=["1997-09-01", "1998-03-01"]),
    rfc("2nd and 15th", S, "FREQ=MONTHLY;COUNT=10;BYMONTHDAY=2,15"),
    rfc("first and last day", "1997-09-30T09:00:00", "FREQ=MONTHLY;COUNT=10;BYMONTHDAY=1,-1"),
    rfc("every 18 months, 10th to 15th", "1997-09-10T09:00:00", "FREQ=MONTHLY;INTERVAL=18;COUNT=10;BYMONTHDAY=10,11,12,13,14,15"),
    rfc("every Tuesday every other month", S, "FREQ=MONTHLY;INTERVAL=2;BYDAY=TU", window=["1997-09-01", "1998-04-01"]),
    rfc("yearly in June and July", "1997-06-10T09:00:00", "FREQ=YEARLY;COUNT=10;BYMONTH=6,7"),
    rfc("every other year January to March", "1997-03-10T09:00:00", "FREQ=YEARLY;INTERVAL=2;COUNT=10;BYMONTH=1,2,3"),
    rfc("every third year on days 1, 100, 200", "1997-01-01T09:00:00", "FREQ=YEARLY;INTERVAL=3;COUNT=10;BYYEARDAY=1,100,200", window=["1997-01-01", "2010-01-01"]),
    rfc("20th Monday of the year", "1997-05-19T09:00:00", "FREQ=YEARLY;BYDAY=20MO", window=["1997-01-01", "2000-01-01"]),
    rfc("Monday of week 20", "1997-05-12T09:00:00", "FREQ=YEARLY;BYWEEKNO=20;BYDAY=MO", window=["1997-01-01", "2000-01-01"]),
    rfc("every Thursday in March", "1997-03-13T09:00:00", "FREQ=YEARLY;BYMONTH=3;BYDAY=TH", window=["1997-01-01", "2000-01-01"]),
    rfc("every Thursday June to August", "1997-06-05T09:00:00", "FREQ=YEARLY;BYDAY=TH;BYMONTH=6,7,8", window=["1997-01-01", "2000-01-01"]),
    rfc("Friday the 13th, with the start excluded", S, "FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13", exdates=[S], window=["1997-09-01", "2001-01-01"]),
    rfc("Saturday after the first Sunday", "1997-09-13T09:00:00", "FREQ=MONTHLY;BYDAY=SA;BYMONTHDAY=7,8,9,10,11,12,13", window=["1997-09-01", "1998-07-01"]),
    rfc("US election day", "1996-11-05T09:00:00", "FREQ=YEARLY;INTERVAL=4;BYMONTH=11;BYDAY=TU;BYMONTHDAY=2,3,4,5,6,7,8", window=["1996-01-01", "2005-01-01"]),
    rfc("third TU, WE or TH", "1997-09-04T09:00:00", "FREQ=MONTHLY;COUNT=3;BYDAY=TU,WE,TH;BYSETPOS=3"),
    rfc("second to last weekday", "1997-09-29T09:00:00", "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-2", window=["1997-09-01", "1998-04-01"]),
    rfc("every 20 minutes by hour and minute", S, "FREQ=DAILY;BYHOUR=9,10,11,12,13,14,15,16;BYMINUTE=0,20,40", window=["1997-09-02", "1997-09-04"]),
    rfc("WKST MO", "1997-08-05T09:00:00", "FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=MO"),
    rfc("WKST SU", "1997-08-05T09:00:00", "FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=SU"),
    rfc("15th and 30th skip February", "2007-01-15T09:00:00", "FREQ=MONTHLY;BYMONTHDAY=15,30;COUNT=5"),
])

ALL_WEEKDAYS = "MO,TU,WE,TH,FR"
write("probes", [case(f"probe {rule}", start, rule, zone) for start, rule, zone in [
    ("2026-03-16T09:00:00", "FREQ=WEEKLY;COUNT=4", AMS), ("2026-10-12T09:00:00", "FREQ=WEEKLY;COUNT=4", AMS),
    ("2026-03-28T02:30:00", "FREQ=DAILY;COUNT=3", AMS), ("2026-10-24T02:30:00", "FREQ=DAILY;COUNT=3", AMS),
    ("2026-03-29T02:30:00", "FREQ=DAILY;COUNT=2", AMS), ("2026-10-25T02:30:00", "FREQ=DAILY;COUNT=2", AMS),
    ("2026-01-31T10:00:00", "FREQ=MONTHLY;COUNT=4", AMS), ("2026-01-30T10:00:00", "FREQ=MONTHLY;BYDAY=-1FR;COUNT=3", AMS),
    ("2026-01-30T17:00:00", f"FREQ=MONTHLY;BYDAY={ALL_WEEKDAYS};BYSETPOS=-1;COUNT=3", AMS),
    ("2026-01-02T17:00:00", f"FREQ=MONTHLY;BYDAY={ALL_WEEKDAYS};BYSETPOS=2;COUNT=3", AMS),
    ("2024-02-29T12:00:00", "FREQ=YEARLY;COUNT=2", AMS), ("2026-06-01T09:00:00", "FREQ=DAILY;UNTIL=20260603T070000Z", AMS),
    ("2026-06-01T00:30:00", "FREQ=DAILY;UNTIL=20260602T223000Z", AMS), ("2026-06-01T09:00:00", "FREQ=DAILY;UNTIL=20260603", AMS),
    ("2026-06-01T09:00:00", "FREQ=DAILY;UNTIL=20260603T090000", AMS), ("2026-06-01", "FREQ=DAILY;UNTIL=20260603", None),
    ("2026-03-23", "FREQ=WEEKLY;COUNT=3", None), ("2026-03-28T08:00:00", "FREQ=DAILY;COUNT=3", None),
    ("1998-02-13T09:00:00", "FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13;COUNT=3", NY),
    ("1996-11-05T09:00:00", "FREQ=YEARLY;INTERVAL=4;BYMONTH=11;BYDAY=TU;BYMONTHDAY=2,3,4,5,6,7,8;COUNT=2", NY),
]])

CHANGES = {
    NY: ["2026-03-08", "2026-11-01", "2027-03-14", "2027-11-07"],
    AMS: ["2026-03-29", "2026-10-25", "2027-03-28", "2027-10-31"],
    "Europe/Dublin": ["2026-03-29", "2026-10-25", "2027-03-28", "2027-10-31"],
    "Australia/Lord_Howe": ["2026-04-05", "2026-10-04"],
    "Africa/Casablanca": ["2026-02-15", "2026-03-22"],
    "Africa/Cairo": ["2026-04-24", "2026-10-30"],
    "America/Sao_Paulo": ["2018-02-18", "2018-11-04"],
    "Pacific/Apia": ["2011-12-30"],
}
write("dst", [
    case(f"{zone} {clock} over {day}", f"{(dt.date.fromisoformat(day) - dt.timedelta(days=1)).isoformat()}T{clock}:00",
         "FREQ=DAILY;COUNT=4", zone, viewer=zone)
    for zone, days in CHANGES.items() for day in days for clock in ("02:30", "01:30", "00:30", "23:30")
])
VIEWERS = ["Pacific/Apia", "Pacific/Honolulu", "Pacific/Kiritimati", AMS]
write("allday", [
    case(f"all-day {rule} of {length} days in {viewer}", start, rule, None, viewer=viewer, days=length,
         window=[start, (dt.date.fromisoformat(start) + dt.timedelta(days=22)).isoformat()])
    for viewer in VIEWERS
    for start, rule, length in [("2026-03-23", "FREQ=WEEKLY;COUNT=3", 1), ("2026-10-19", "FREQ=WEEKLY", 1),
                                ("2026-03-27", "FREQ=DAILY;INTERVAL=3", 2), ("2026-10-24", None, 3),
                                ("2026-03-29", "FREQ=DAILY;UNTIL=20260402", 1), ("2028-02-29", "FREQ=YEARLY", 1)]
])
write("floating", [
    case(f"floating {rule} in {viewer}", start, rule, None, viewer=viewer,
         window=["2026-03-20", "2026-04-10"])
    for viewer in (NY, AMS, "Asia/Tokyo")
    for start, rule in [("2026-03-28T08:00:00", "FREQ=DAILY;COUNT=4"), ("2026-03-29T02:30:00", None),
                        ("2026-03-22T23:30:00", "FREQ=WEEKLY")]
])
until_cases = []
for start, zone, kind in [("2026-06-01T09:00:00", AMS, "zoned"), ("2026-06-01", None, "date"), ("2026-06-01T09:00:00", "UTC", "utc")]:
    last = wall("2026-06-04" if kind == "date" else "2026-06-04T09:00:00")
    for label, delta in [("equal", 0), ("one second before", -1), ("one second after", 1)]:
        edge = last + dt.timedelta(seconds=delta)
        utc = edge if kind == "date" else to_utc(edge, zone).replace(tzinfo=None)
        for form, text in [("local", edge.strftime("%Y%m%dT%H%M%S")), ("utc", utc.strftime("%Y%m%dT%H%M%SZ")), ("date", edge.strftime("%Y%m%d"))]:
            until_cases.append(case(f"{kind} until {form} {label}", start, f"FREQ=DAILY;UNTIL={text}", zone))
write("until", until_cases)
write("count", [
    case(f"count {i}", start, rule, AMS, rdates=r, exdates=x) for i, (start, rule, r, x) in enumerate([
        ("2026-06-01T09:00:00", "FREQ=DAILY;COUNT=1", [], []),
        ("2026-06-01T09:00:00", "FREQ=DAILY;COUNT=5", [], ["2026-06-03T09:00:00"]),
        ("2026-06-01T09:00:00", "FREQ=DAILY;COUNT=5", ["2026-06-10T09:00:00"], []),
        ("2026-06-01T09:00:00", "FREQ=DAILY;COUNT=5", ["2026-06-10T09:00:00"], ["2026-06-03T09:00:00"]),
        ("2026-06-02T09:00:00", "FREQ=WEEKLY;BYDAY=MO;COUNT=4", [], []),
        ("2026-06-02T09:00:00", "FREQ=WEEKLY;BYDAY=MO;COUNT=1", [], []),
        ("2026-06-02T09:00:00", "FREQ=MONTHLY;BYMONTHDAY=15;COUNT=3", [], []),
        ("2026-06-02T09:00:00", "FREQ=MONTHLY;BYMONTHDAY=15;COUNT=3", [], ["2026-06-02T09:00:00"]),
        ("2026-06-01T09:00:00", "FREQ=DAILY;COUNT=3", ["2026-06-02T09:00:00"], []),
        ("2026-06-01T09:00:00", "FREQ=DAILY;BYHOUR=9,17;COUNT=5", [], []),
        ("2026-06-01T12:00:00", "FREQ=DAILY;BYHOUR=9,17;COUNT=5", [], []),
        ("2024-02-29T09:00:00", "FREQ=YEARLY;COUNT=2", [], []),
        ("2026-01-31T09:00:00", "FREQ=MONTHLY;COUNT=7", [], []),
        ("2026-06-01T09:00:00", "FREQ=DAILY;COUNT=2", [], ["2026-06-01T09:00:00", "2026-06-02T09:00:00"]),
        ("2026-06-01T09:00:00", "FREQ=WEEKLY;INTERVAL=3;COUNT=4", [], []),
        ("2026-06-01T09:00:00", "FREQ=YEARLY;BYMONTH=6,12;BYDAY=1MO;COUNT=6", [], []),
    ])
])


def table(name, rows, zone=AMS):
    write(name, [case(f"{name} {rule} from {start}", start, rule, zone) for start, rule in rows])


table("bysetpos", [
    ("2026-01-30T17:00:00", f"FREQ=MONTHLY;BYDAY={ALL_WEEKDAYS};BYSETPOS=-1;COUNT=12"),
    ("2026-01-29T17:00:00", f"FREQ=MONTHLY;BYDAY={ALL_WEEKDAYS};BYSETPOS=-2;COUNT=12"),
    ("2026-01-01T17:00:00", f"FREQ=MONTHLY;BYDAY={ALL_WEEKDAYS};BYSETPOS=1;COUNT=12"),
    ("2026-01-01T17:00:00", f"FREQ=MONTHLY;BYDAY={ALL_WEEKDAYS};BYSETPOS=1,-1;COUNT=12"),
    ("2026-01-01T17:00:00", "FREQ=MONTHLY;BYMONTHDAY=1,10,20,31;BYSETPOS=-1;COUNT=8"),
    ("2026-01-01T09:00:00", "FREQ=DAILY;BYHOUR=9,12,17;BYSETPOS=-1;COUNT=6"),
    ("2026-01-05T09:00:00", "FREQ=WEEKLY;BYDAY=MO,WE,FR;BYSETPOS=2;COUNT=6"),
    ("2026-01-07T09:00:00", "FREQ=WEEKLY;BYDAY=MO,WE,FR;BYSETPOS=-1;COUNT=6"),
    ("2026-01-04T09:00:00", "FREQ=WEEKLY;BYDAY=MO,SU;BYSETPOS=-1;WKST=SU;COUNT=6"),
    ("2026-01-04T09:00:00", "FREQ=WEEKLY;BYDAY=MO,SU;BYSETPOS=-1;WKST=MO;COUNT=6"),
    ("2026-01-01T09:00:00", "FREQ=YEARLY;BYMONTH=1,6;BYDAY=MO;BYSETPOS=1,-1;COUNT=8"),
    ("2026-01-02T09:00:00", "FREQ=YEARLY;BYDAY=FR;BYSETPOS=10;COUNT=4"),
    ("2026-01-02T09:00:00", "FREQ=MONTHLY;BYDAY=5FR;BYSETPOS=1;COUNT=6"),
    ("2026-01-02T09:00:00", "FREQ=MONTHLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1;COUNT=4"),
])
table("byweekno", [(f"{year}-01-06T09:00:00", f"FREQ=YEARLY;BYWEEKNO={week};BYDAY=TU;WKST={first}")
                   for year in (2020, 2024, 2026) for week in (1, 20, 53) for first in ("MO", "SU")])
table("monthly", [("2026-01-01T09:00:00", f"FREQ=MONTHLY;{part};COUNT=14") for part in [
    "BYMONTHDAY=29", "BYMONTHDAY=30", "BYMONTHDAY=31", "BYMONTHDAY=-1", "BYMONTHDAY=-31", "BYMONTHDAY=1,15,-1",
    "BYDAY=1MO", "BYDAY=-1FR", "BYDAY=2TU,4TU", "BYDAY=5SU", "BYDAY=-5SU", "BYDAY=MO", "BYDAY=1MO,-1MO",
    "BYMONTH=2;BYMONTHDAY=29", "BYMONTH=4,6;BYMONTHDAY=31", "INTERVAL=2", "INTERVAL=3;BYDAY=1SU",
    "BYDAY=FR;BYMONTHDAY=13", "BYDAY=SA,SU;BYMONTHDAY=1,2", "INTERVAL=12", "BYMONTHDAY=28,29,30,31",
] if part not in ("BYMONTH=4,6;BYMONTHDAY=31",)])
table("yearly", [("2024-02-29T09:00:00", f"FREQ=YEARLY;{part}") for part in [
    "INTERVAL=1", "BYMONTH=2", "BYMONTH=3", "BYMONTH=1,12", "BYYEARDAY=1", "BYYEARDAY=366", "BYYEARDAY=-1",
    "BYYEARDAY=60,-60", "BYDAY=MO;BYMONTH=5", "BYDAY=1MO", "BYDAY=-1SU", "BYDAY=53FR", "BYMONTHDAY=29",
    "BYMONTHDAY=-1;BYMONTH=2", "INTERVAL=4", "BYDAY=FR;BYMONTHDAY=13",
]])
JUNE = "2026-06-01T09:00:00"
write("rdate-exdate", [
    case(f"exceptions {i}", JUNE, rule, AMS, rdates=r, exdates=x, window=["2026-05-30", "2026-07-01"])
    for i, (rule, r, x) in enumerate([
        ("FREQ=DAILY;COUNT=2", ["2026-06-02T09:00:00"], []),
        ("FREQ=DAILY;COUNT=2", ["2026-06-10T09:00:00", "2026-06-10T09:00:00"], []),
        ("FREQ=DAILY;COUNT=2", ["2026-06-10T09:00:00"], ["2026-06-10T09:00:00"]),
        ("FREQ=DAILY;COUNT=5", [], ["2026-06-03"]),
        ("FREQ=DAILY;COUNT=5", ["2026-06-10"], []),
        ("FREQ=DAILY;COUNT=5", [], ["2026-06-03T10:00:00"]),
        ("FREQ=DAILY;COUNT=5", [], [JUNE]),
        (None, ["2026-06-04T09:00:00", "2026-06-08T14:00:00"], []),
        (None, ["2026-06-04T09:00:00"], [JUNE]),
        ("FREQ=WEEKLY", ["2026-05-31T09:00:00"], []),
        ("FREQ=DAILY;BYHOUR=9,17;COUNT=8", [], ["2026-06-02"]),
        ("FREQ=DAILY;BYHOUR=9,17;COUNT=8", [], ["2026-06-02T17:00:00"]),
        ("FREQ=DAILY;COUNT=3", ["2026-06-02T11:00:00"], []),
        ("FREQ=DAILY;COUNT=3", [], ["2026-07-01T09:00:00"]),
    ])
])
