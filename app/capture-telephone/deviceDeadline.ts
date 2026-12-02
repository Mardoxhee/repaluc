// Mobile browsers can suspend native image processing or storage when returning
// from the camera. Give the caller a result even if the native callback is lost.
export function withDeviceDeadline<T>(work: Promise<T>, milliseconds: number, message: string, onTimeout?: () => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(message));
      onTimeout?.();
    }, milliseconds);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
