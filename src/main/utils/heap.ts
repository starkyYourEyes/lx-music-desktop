import { Session } from 'node:inspector/promises'

/**
 * Collect the garbage of the calling thread and give its memory back to the system. V8 leaves garbage
 * until its heap is full, and even then keeps most of the freed pages for itself. The inspector has
 * the only call that returns them; it works inside the process, no debugging port is opened.
 */
export const collectOwnGarbage = async(): Promise<void> => {
  const session = new Session()
  session.connect()
  try {
    await session.post('HeapProfiler.collectGarbage')
  } finally {
    session.disconnect()
  }
}
