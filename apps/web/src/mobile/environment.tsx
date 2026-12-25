export function isProduction(name: string) {
  return ["prod", "production"].includes(name.toLowerCase());
}
