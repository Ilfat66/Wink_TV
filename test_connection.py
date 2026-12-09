import asyncio
import unittest
from unittest.mock import AsyncMock

from connection import maintain_connection


class ReconnectTests(unittest.IsolatedAsyncioTestCase):
    async def test_disconnect_retries_and_logs_reason(self):
        session = AsyncMock(side_effect=[ConnectionError('socket closed'), OSError('refused'), 'last-window-closed'])
        sleep = AsyncMock()
        with self.assertLogs(level='INFO') as logs:
            reason = await maintain_connection(session, lambda: True, sleep=sleep)
        self.assertEqual(reason, 'last-window-closed')
        self.assertEqual(session.await_count, 3)
        self.assertEqual([c.args[0] for c in sleep.await_args_list], [1, 2])
        self.assertTrue(any('socket closed' in row for row in logs.output))
        self.assertTrue(any('reason=last-window-closed' in row for row in logs.output))

    async def test_closed_chrome_does_not_restart(self):
        session = AsyncMock(side_effect=ConnectionError('closed'))
        sleep = AsyncMock()
        with self.assertLogs(level='INFO'):
            self.assertEqual(await maintain_connection(session, lambda: False, sleep=sleep), 'chrome-exited')
        sleep.assert_not_awaited()

    async def test_unknown_browser_does_not_fail_silently(self):
        elapsed = [0]
        async def sleep(seconds):
            elapsed[0] += seconds
        session = AsyncMock(side_effect=ConnectionError('unreachable'))
        with self.assertLogs(level='INFO'), self.assertRaisesRegex(RuntimeError, '60 seconds'):
            await maintain_connection(session, lambda: None, sleep=sleep, clock=lambda: elapsed[0])

    async def test_cancel_is_not_retried(self):
        session = AsyncMock(side_effect=asyncio.CancelledError())
        with self.assertLogs(level='INFO'), self.assertRaises(asyncio.CancelledError):
            await maintain_connection(session, lambda: True, sleep=AsyncMock())


if __name__ == '__main__':
    unittest.main()
