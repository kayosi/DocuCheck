export function PageHeader({ title, description }: { title: string; description?: string }) {
  return (
    <header className="mb-6">
      <h1 className="text-2xl font-semibold break-words sm:text-3xl">{title}</h1>
      {description ? <p className="mt-1.5 max-w-2xl text-ink-muted">{description}</p> : null}
    </header>
  );
}
