export async function execute(callback: (value: number) => Promise<number> | number) {
  return (await callback(100)) * 2
}
export async function nested(callback: (value: number) => Promise<number>) {
  return callback(20)
}
export async function callbackError(callback: () => unknown) { return callback() }
export function createHandler() { return (value: number) => value * 2 }
export async function multiple(first: (value: number) => number, second: (value: number) => number) {
  return (await first(10)) + (await second(20))
}
