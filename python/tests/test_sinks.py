import json
import logging
import threading
import time
from datetime import UTC, datetime, timedelta

from spanlog import ErrorInfo, SpanEvent, Spanlog, json_sink, logging_sink, pretty_sink, render
from support import ListSink


def fixed_event(**rest):
    return SpanEvent(
        time=datetime(2026, 10, 24, 14, 15, 3, 120999, tzinfo=UTC),
        service="shop",
        action="call",
        phase="DONE",
        target="X.y",
        duration_ms=3.0,
        **rest,
    )


def test_pretty_sink_writes_one_text_per_event():
    written = []
    pretty_sink(written.append).write(render(fixed_event(), 420))
    assert written == ["2026-10-24 21:15:03.120 +07:00 INFO  [shop] req=- call X.y | DONE 3ms\n"]


def test_json_sink_writes_fields_in_spec_order():
    written = []
    json_sink(written.append).write(render(fixed_event(), 420))
    assert written[0] == (
        '{"time":"2026-10-24T14:15:03.120Z","level":"info","service":"shop","action":"call",'
        '"target":"X.y","phase":"DONE","ms":3,"msg":"call X.y | DONE 3ms"}\n'
    )
    json.loads(written[0])


def test_logging_sink_hands_fields_to_the_logger(caplog):
    logger = logging.getLogger("spanlog-test")
    err = ErrorInfo(message="x", name="ValueError", stack="ValueError: x\n    at f (a.py:1)")
    event = fixed_event(status=200, err=err, first_report=True, summary={"b": 2})
    with caplog.at_level(logging.INFO, logger="spanlog-test"):
        logging_sink(logger).write(render(event, 0))
    record = caplog.records[0]
    assert record.levelno == logging.INFO
    assert record.getMessage() == 'call X.y | DONE 3ms {"b":2}'
    assert (record.service, record.phase, record.ms, record.target) == ("shop", "DONE", 3, "X.y")


def test_percent_in_a_message_survives_logging(caplog):
    logger = logging.getLogger("spanlog-test")
    with caplog.at_level(logging.INFO, logger="spanlog-test"):
        event = SpanEvent(
            time=datetime(2026, 10, 24, tzinfo=UTC),
            service="shop",
            action="request",
            phase="START",
            target="GET /a%0Ab",
        )
        logging_sink(logger).write(render(event, 0))
    assert caplog.records[0].getMessage() == "GET /a%0Ab | START"


def test_the_emitted_time_is_aware_and_utc():
    sink = ListSink()
    log = Spanlog(service="shop", sink=sink)
    log.start_request("GET /x")
    assert sink.rendered[0].time.utcoffset() == timedelta(0)


def test_the_readable_line_uses_the_offset_of_the_host():
    sink = ListSink()
    log = Spanlog(service="shop", sink=sink)
    log.start_request("GET /x")
    # The offset is the third token of the readable line, between the clock and the level.
    local = datetime.now(UTC).astimezone().strftime("%z")
    assert sink.rendered[0].lines[0].split(" ")[2] == f"{local[:3]}:{local[3:]}"


def test_logging_sink_maps_warn_to_the_logging_level(caplog):
    logger = logging.getLogger("spanlog-test")
    event = SpanEvent(
        time=datetime(2026, 10, 24, 14, 15, 3, 120999, tzinfo=UTC),
        service="shop",
        action="call",
        phase="SLOW",
        target="X.y",
        duration_ms=501.0,
    )
    with caplog.at_level(logging.INFO, logger="spanlog-test"):
        logging_sink(logger).write(render(event, 0))
    assert caplog.records[0].levelno == logging.WARNING


def test_sink_writes_from_two_threads_do_not_overlap():
    inside = []
    overlaps = []
    written = []

    def write_text(text):
        inside.append(threading.get_ident())
        time.sleep(0.05)
        if len(inside) > 1:
            overlaps.append(len(inside))
        inside.pop()
        written.append(text)

    log = Spanlog(service="shop", sink=pretty_sink(write_text))
    start = threading.Barrier(2)

    def emit():
        start.wait()
        log.start_request("GET /x")

    threads = [threading.Thread(target=emit) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(written) == 2
    assert overlaps == []
