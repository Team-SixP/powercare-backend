import { EventEmitter } from 'node:events';
import { jest, describe, it, expect, afterEach } from '@jest/globals';
import {
  openStream,
  publish,
  streamCount,
  closeAllStreams,
} from '../../../src/modules/notifications/realtime.js';

function fakeStream() {
  const req = new EventEmitter();
  const res = {
    writeHead: jest.fn(),
    write: jest.fn(),
    end: jest.fn(() => req.emit('close')),
  };
  return { req, res };
}

describe('realtime streams', () => {
  afterEach(() => {
    closeAllStreams();
    jest.useRealTimers();
  });

  it('closes a stream after 15 minutes so the reconnect checks access again', () => {
    jest.useFakeTimers();
    const { req, res } = fakeStream();
    openStream(req, res, { user: { id: 'u1', role: 'MANAGER' }, estateIds: ['e1'] });
    expect(streamCount()).toBe(1);

    jest.advanceTimersByTime(15 * 60_000 - 1);
    expect(res.end).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(res.end).toHaveBeenCalledTimes(1);
    expect(streamCount()).toBe(0);

    publish('report.created', { id: 'r1' }, { estateId: 'e1' });
    expect(res.write).not.toHaveBeenCalledWith(expect.stringContaining('report.created'));
  });
});
