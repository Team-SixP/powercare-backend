import { EventEmitter } from 'node:events';
import { describe, it, expect } from '@jest/globals';
import { limitConcurrentUploads } from '../../src/middleware/upload.js';

const multipart = () => ({ is: (type) => (type === 'multipart/form-data' ? type : false) });
const plain = () => ({ is: () => false });
const response = () => Object.assign(new EventEmitter(), { set() {} });

/** Runs the middleware; returns what next() got (undefined = let through). */
function run(middleware, req, res = response()) {
  let result = 'not called';
  middleware(req, res, (err) => (result = err));
  return { result, res };
}

describe('limitConcurrentUploads', () => {
  it('lets up to max uploads through, then answers 503 UPLOADS_BUSY', () => {
    const slots = limitConcurrentUploads(2);

    expect(run(slots, multipart()).result).toBeUndefined();
    expect(run(slots, multipart()).result).toBeUndefined();
    expect(run(slots, multipart()).result).toMatchObject({ status: 503, code: 'UPLOADS_BUSY' });
  });

  it('frees the slot when the response ends, once only', () => {
    const slots = limitConcurrentUploads(1);
    const { res } = run(slots, multipart());
    expect(run(slots, multipart()).result).toMatchObject({ status: 503 });

    // Node emits both on a normal response; the slot must be freed once, not twice.
    res.emit('finish');
    res.emit('close');

    expect(run(slots, multipart()).result).toBeUndefined();
    expect(run(slots, multipart()).result).toMatchObject({ status: 503 });
  });

  it('frees the slot when the client goes away mid-upload', () => {
    const slots = limitConcurrentUploads(1);
    const { res } = run(slots, multipart());

    res.emit('close');

    expect(run(slots, multipart()).result).toBeUndefined();
  });

  it('does not count requests without photos', () => {
    const slots = limitConcurrentUploads(1);
    run(slots, multipart());

    expect(run(slots, plain()).result).toBeUndefined();
  });
});
