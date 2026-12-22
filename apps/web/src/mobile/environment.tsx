export function isProduction(name: string) {
  return ["prod", "production"].includes(name.toLowerCase());
}

export function Environment({ name }: { name: string }) {
  return isProduction(name) ? (
    <span className="sb-production">{name}</span>
  ) : (
    <>{name}</>
  );
}
