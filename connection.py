"""Retry a lost controller connection while the user's Chrome process is alive."""
import asyncio
import logging
import time


async def maintain_connection(session, browser_alive, *, sleep=asyncio.sleep, clock=time.monotonic):
    failures = 0
    unknown_since = None
    while True:
        try:
            reason = await session()
            logging.info('Controller session ended: reason=%s', reason)
            return reason
        except asyncio.CancelledError:
            logging.info('Controller session cancelled')
            raise
        except Exception:
            failures += 1
            logging.warning('Controller connection lost: attempt=%s; retrying', failures, exc_info=True)
            alive = browser_alive()
            if alive is False:
                logging.info('Chrome process exited; controller will stop')
                return 'chrome-exited'
            if alive is None:
                if unknown_since is None:
                    unknown_since = clock()
                elif clock() - unknown_since >= 60:
                    raise RuntimeError('Chrome connection unavailable for 60 seconds; browser PID could not be determined')
            else:
                unknown_since = None
            delay = min(10, 2 ** min(failures - 1, 4))
            logging.info('Controller reconnect scheduled: delay=%ss', delay)
            await sleep(delay)
