import asyncio
import warnings

import pytest

from spanlog import Spanlog, SpanlogWarning, get_request_id
from support import ClassRaises, Inventory, make


def test_call_params_redacted_and_summary_counted():
    log, sink = make()
    assert log.call("load", lambda: [1, 2], params={"id": 7, "email": "a@b.c"}) == [1, 2]
    assert sink.rendered[0].msg == 'call load | START {"email":"[REDACTED]","id":7}'
    assert sink.rendered[1].msg.endswith('ms {"count":2}')


def test_a_wrapped_method_inside_call_keeps_the_frame_around_it():
    log, sink = make()
    inventory = log.traced(Inventory(), "Inventory")

    class Repo:
        def find(self):
            return log.call("cache", inventory.reserve)

        async def afind(self):
            return await log.acall("cache", inventory.areserve)

    repo = log.traced(Repo(), "Repo")
    repo.find()
    asyncio.run(repo.afind())
    assert sink.msgs[2] == "Repo.find - call Inventory.reserve | START"
    assert sink.msgs[8] == "Repo.afind - call Inventory.areserve | START"


def test_call_of_a_coroutine_ends_when_the_coroutine_ends():
    log, sink = make()

    async def load():
        return [1, 2]

    async def main():
        pending = log.call("load", lambda: load())
        assert [r.fields["phase"] for r in sink.rendered] == ["START"]
        return await pending

    assert asyncio.run(main()) == [1, 2]
    assert [r.fields["phase"] for r in sink.rendered] == ["START", "DONE"]
    assert sink.rendered[1].fields["summary"] == {"count": 2}


def test_call_of_a_coroutine_that_fails_ends_with_failed():
    log, sink = make()

    async def load():
        raise ValueError("stock not available")

    async def main():
        await log.call("load", lambda: load())

    with pytest.raises(ValueError, match="stock not available"):
        asyncio.run(main())
    assert [r.fields["phase"] for r in sink.rendered] == ["START", "FAILED"]
    assert sink.rendered[1].level == "error"


def test_call_of_a_task_ends_when_it_returns():
    log, sink = make()

    async def load():
        return 1

    async def main():
        task = log.call("load", lambda: asyncio.ensure_future(load()))
        assert [r.fields["phase"] for r in sink.rendered] == ["START", "DONE"]
        return await task

    assert asyncio.run(main()) == 1


def test_call_of_a_coroutine_hands_its_value_to_summarize():
    log, sink = make()

    async def load():
        return 42

    async def main():
        return await log.call("load", lambda: load(), summarize=lambda value: {"value": value + 1})

    assert asyncio.run(main()) == 42
    assert sink.rendered[1].fields["summary"] == {"value": 43}


def test_call_of_a_coroutine_keeps_its_request_in_another_task():
    log, sink = make()

    async def load():
        await asyncio.sleep(0)
        return get_request_id()

    async def main():
        with log.with_request("r1"):
            pending = log.call("load", lambda: load())
        return await asyncio.create_task(pending)

    assert asyncio.run(main()) == "r1"
    assert [r.fields["reqId"] for r in sink.rendered] == ["r1", "r1"]


def test_call_returns_a_value_whose_class_attribute_raises():
    log, sink = make()
    value = ClassRaises()
    assert log.call("value", lambda: value, summarize=lambda _: {}) is value
    assert [r.fields["phase"] for r in sink.rendered] == ["START", "DONE"]


def test_call_without_summarize_does_not_warn_for_a_value_whose_class_attribute_raises():
    log, sink = make()
    value = ClassRaises()
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        assert log.call("value", lambda: value) is value
    assert [str(w.message) for w in caught] == []
    assert [r.fields["phase"] for r in sink.rendered] == ["START", "DONE"]


def test_call_counts_a_subclass_of_list():
    class Rows(list):
        pass

    log, sink = make()
    log.call("rows", lambda: Rows([1, 2]))
    assert sink.rendered[1].fields["summary"] == {"count": 2}


def test_fn_of_call_sees_the_request():
    log, sink = make()
    with log.with_request("r1"):
        assert log.call("load", get_request_id) == "r1"
    assert [r.fields["reqId"] for r in sink.rendered] == ["r1", "r1"]


def test_call_of_a_coroutine_counts_fn_and_the_coroutine_against_slow_ms(monkeypatch):
    log, sink = make(slow_ms=30)
    now = [0.0]
    monkeypatch.setattr("spanlog._core.time.perf_counter", lambda: now[0])

    async def load():
        now[0] += 0.02
        return 1

    def start():
        now[0] += 0.02
        return load()

    assert asyncio.run(log.call("load", start)) == 1
    assert [r.fields["phase"] for r in sink.rendered] == ["START", "SLOW"]


def test_acall_summary():
    log, sink = make()

    async def load():
        return {"n": 1}

    asyncio.run(log.acall("load", load, summarize=lambda result: {"n": result["n"], "token": "t"}))
    assert sink.rendered[1].msg.endswith('ms {"n":1,"token":"[REDACTED]"}')


def test_call_rejects_async_with_a_way_out():
    log, _ = make()

    async def load():
        return 1

    with pytest.raises(TypeError, match="acall"):
        log.call("load", load)


def test_broken_sink_warns_and_the_call_goes_on():
    class Broken:
        def write(self, rendered):
            raise OSError("disk full")

    log = Spanlog(service="shop", sink=Broken())
    with pytest.warns(SpanlogWarning, match="spanlog sink failed: disk full"):
        assert log.call("step", lambda: 1) == 1


def test_warning_filter_set_to_error_does_not_fail_the_call():
    class Broken:
        def write(self, rendered):
            raise OSError("disk full")

    log = Spanlog(service="shop", sink=Broken())
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        assert log.call("step", lambda: 1) == 1


def test_warning_hook_that_raises_does_not_fail_the_call_or_hide_its_error(monkeypatch):
    class Broken:
        def write(self, rendered):
            raise OSError("disk full")

    def raising_hook(*args, **kwargs):
        raise RuntimeError("hook failed")

    original = ValueError("stock not available")

    def fail():
        raise original

    log = Spanlog(service="shop", sink=Broken())
    with warnings.catch_warnings():
        warnings.simplefilter("always")
        monkeypatch.setattr(warnings, "showwarning", raising_hook)
        assert log.call("step", lambda: 1) == 1
        with pytest.raises(ValueError) as raised:
            log.call("step", fail)
    assert raised.value is original


def test_broken_summarize_warns_and_the_call_goes_on():
    log, sink = make()
    with pytest.warns(SpanlogWarning, match="summarize failed for step"):
        assert log.call("step", lambda: 1, summarize=lambda result: 1 / 0) == 1
    assert sink.rendered[-1].fields["phase"] == "DONE"


def test_params_that_cannot_be_read_are_left_out():
    class Unreadable(dict):
        def items(self):
            raise RuntimeError("unreadable params")

    log, sink = make()
    with pytest.warns(SpanlogWarning, match="params failed"):
        log.call("load", lambda: 1, params={"row": Unreadable()})
    assert sink.rendered[0].fields.get("params") is None
    assert sink.rendered[0].msg == "call load | START"


def test_a_set_in_params_is_sorted_by_repr():
    # repr(11) sorts before repr(2), while the set itself iterates 2 first.
    log, sink = make()
    log.call("load", lambda: 1, params={"sizes": {2, 11}})
    assert sink.rendered[0].fields["params"] == {"sizes": [11, 2]}
