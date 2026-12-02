"""Compares random rules with python-dateutil. Prints one line per rule:
start|rule|end|dates. Run by the ignored differential test."""
import datetime as dt
import random
import signal
import sys

from dateutil.rrule import rrulestr

DAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]
random.seed(20261201)


def some(values, most):
    return ",".join(map(str, sorted(random.sample(values, random.randint(1, most)))))


def make():
    freq = random.choice(["DAILY", "WEEKLY", "WEEKLY", "MONTHLY", "MONTHLY", "YEARLY"])
    parts = [f"FREQ={freq}"]
    if random.random() < 0.5:
        parts.append(f"INTERVAL={random.randint(1, 5)}")
    if random.random() < 0.3:
        parts.append("BYMONTH=" + some(range(1, 13), 4))
    if freq != "WEEKLY" and random.random() < 0.35:
        parts.append("BYMONTHDAY=" + some([n for n in range(-31, 32) if n], 4))
    if freq == "YEARLY" and random.random() < 0.15:
        parts.append("BYYEARDAY=" + some([n for n in range(-366, 367) if n], 4))
    weeks = freq == "YEARLY" and random.random() < 0.2 and len(parts) < 3
    if weeks:
        parts.append("BYWEEKNO=" + some([n for n in range(-53, 54) if n], 3))
    if random.random() < 0.5:
        if freq in ("MONTHLY", "YEARLY") and not weeks and random.random() < 0.6:
            days = random.sample(DAYS, random.randint(1, 3))
            parts.append("BYDAY=" + ",".join(f"{random.choice([-4, -2, -1, 1, 2, 3, 4])}{day}" for day in days))
        else:
            parts.append("BYDAY=" + ",".join(random.sample(DAYS, random.randint(1, 4))))
    if random.random() < 0.08:
        parts.append("BYHOUR=" + some(range(24), 3))
    if random.random() < 0.08:
        parts.append("BYMINUTE=" + some([0, 15, 30, 45], 2))
    if any(part.startswith("BY") for part in parts) and random.random() < 0.25:
        parts.append("BYSETPOS=" + some([-3, -2, -1, 1, 2, 3], 2))
    if random.random() < 0.4:
        parts.append("WKST=" + random.choice(DAYS))
    day = dt.date(random.randint(1995, 2026), random.randint(1, 12), random.randint(1, 28))
    start = dt.datetime.combine(day, dt.time(random.randint(0, 23), random.choice([0, 15, 30])))
    return start, ";".join(parts)


class Slow(Exception):
    pass


def stop(*_):
    raise Slow


signal.signal(signal.SIGALRM, stop)
skipped = 0
written = 0
while written < int(sys.argv[1]):
    start, rule = make()
    end = start + dt.timedelta(days=365 * 12)
    count = random.randint(1, 30) if random.random() < 0.4 else 0
    found = [start]
    signal.setitimer(signal.ITIMER_REAL, 0.5)
    try:
        for value in rrulestr(rule, dtstart=start):
            if value >= end or len(found) >= (count or 40):
                break
            if value != start:
                found.append(value)
    except Slow:
        skipped += 1
        continue
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
    text = rule + (f";COUNT={count}" if count else "")
    print(f"{start.isoformat()}|{text}|{end.date()}|{' '.join(value.isoformat() for value in found)}")
    written += 1
print(f"skipped {skipped} slow rules", file=sys.stderr)
