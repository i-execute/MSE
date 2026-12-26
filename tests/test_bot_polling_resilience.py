import asyncio
from unittest.mock import AsyncMock

import pytest

from test_bot_ui import URL, bot_fixture
from bot import main
from bot.i18n import text as tr


@pytest.mark.parametrize('bad_poll',['not-a-number','NaN','Infinity','-Infinity'])
def test_invalid_poll_interval_keeps_monitor_alive(tmp_path, monkeypatch, bad_poll):
    async def run():
        bot,_,_=bot_fixture(tmp_path)
        bot.notifications=AsyncMock()
        seen=[]
        async def tick(seconds):
            seen.append(seconds)
            if len(seen)>1:raise asyncio.CancelledError
        monkeypatch.setattr(main.asyncio,'sleep',tick)
        monkeypatch.setenv('MSE_PING_EVERY',bad_poll)
        monkeypatch.setattr(main,'panel_url',lambda _:URL)
        monkeypatch.setattr(main,'settings',lambda:{'MSE_REQUEST_NOTIFY_EVERY':'20'})
        with pytest.raises(asyncio.CancelledError):await bot.watch()
        bot.notifications.assert_awaited_once_with(20)
        assert seen==[15,15]
    asyncio.run(run())


@pytest.mark.parametrize('config,expected',[({},20),({'MSE_REQUEST_NOTIFY_EVERY':'0'},0),
    ({'MSE_REQUEST_NOTIFY_EVERY':'non-numeric'},0),({'MSE_REQUEST_NOTIFY_EVERY':'-18'},0),
    ({'MSE_REQUEST_NOTIFY_EVERY':'150'},150)])
def test_bad_milestone_setting_does_not_stop_all_notices(tmp_path,monkeypatch,config,expected):
    async def run():
        bot,_,_=bot_fixture(tmp_path)
        bot.notifications=AsyncMock()
        calls=0
        async def once(_):
            nonlocal calls
            calls+=1
            if calls>1:raise asyncio.CancelledError
        monkeypatch.setattr(main.asyncio,'sleep',once)
        monkeypatch.setattr(main,'settings',lambda:config)
        monkeypatch.setattr(main,'panel_url',lambda _:URL)
        with pytest.raises(asyncio.CancelledError):await bot.watch()
        bot.notifications.assert_awaited_once_with(expected)
    asyncio.run(run())


@pytest.mark.parametrize('bad', [None,{}, {'applications':None}, {'applications':'broken'}])
def test_bad_access_queue_never_discards_unacked_ids_or_starves_dump(tmp_path,bad):
    async def run():
        bot,_,gateway=bot_fixture(tmp_path)
        bot.send=AsyncMock()
        key='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
        bot.delivered_applications.add(key)
        gateway.applications.return_value=bad
        gateway.dump_notifications.return_value={'notifications':[{'id':'a'*32}]}
        with pytest.raises(ValueError):await bot.notifications(0)
        assert bot.delivered_applications=={key}
        bot.send.assert_awaited_once_with(tr('dumps',count=1))
        gateway.acknowledge_dump.assert_called_once_with('a'*32)
    asyncio.run(run())


def test_retrying_ack_does_not_starve_other_queues(tmp_path):
    async def run():
        bot,_,gateway=bot_fixture(tmp_path)
        bot.send=AsyncMock()
        key='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
        gateway.applications.return_value={'applications':[{'id':key}]}
        gateway.acknowledge_application.side_effect=OSError('unavailable')
        gateway.dump_notifications.return_value={'notifications':[{'id':'a'*32}]}
        gateway.admin_state.return_value={'devices':[{'deviceId':'mse-'+'1'*16,'requests':40,'moodleId':'44'}]}
        with pytest.raises(OSError):await bot.notifications(20)
        assert [x.args[0] for x in bot.send.await_args_list]==[tr('application_request')+'\n'+tr('application_review'),tr('dumps',count=1),tr('milestone',user='44',count=40)]
        gateway.acknowledge_application.side_effect=None
        await bot.notifications(20)
        assert bot.send.await_count==3
    asyncio.run(run())


def test_telegram_delivery_failure_never_acks_unsent_or_starts_next_send(tmp_path):
    async def run():
        bot,_,gateway=bot_fixture(tmp_path)
        key='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
        gateway.applications.return_value={'applications':[{'id':key}]}
        gateway.dump_notifications.return_value={'notifications':[{'id':'a'*32}]}
        bot.send=AsyncMock(side_effect=TimeoutError('unconfirmed'))
        with pytest.raises(TimeoutError):await bot.notifications(0)
        assert bot.send.await_count==1 and not bot.delivered_applications
        gateway.acknowledge_application.assert_not_called();gateway.acknowledge_dump.assert_not_called()
    asyncio.run(run())


@pytest.mark.parametrize('steps,totals,expected',[
    ([20,10],[40,40],[40]),
    ([10,25],[49,50],[49,50]),
    ([10,10,10,10],[41,2,9,10],[41,10]),
    ([20,20,20],[19,20,20],[20]),
])
def test_notification_interval_changes_follow_actual_counter_crossings(tmp_path,steps,totals,expected):
    async def run():
        bot,_,gateway=bot_fixture(tmp_path);bot.send=AsyncMock()
        for step,requests in zip(steps,totals):
            gateway.admin_state.return_value={'devices':[{'deviceId':'mse-'+'1'*16,'requests':requests,'moodleId':'44'}]}
            await bot.notifications(step)
        assert [x.args[0] for x in bot.send.await_args_list]==[tr('milestone',user='44',count=n) for n in expected]
    asyncio.run(run())
