export async function execute(callback: (value: number) => Promise<number> | number) {
  const result = await callback(100)
  return result * 2
}

export function createHandler() {
  return (value: number) => value * 2
}
