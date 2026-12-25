export function ItemCardSkeletonGrid({ count = 3 }: { count?: number }) {
  return (
    <div
      className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
      aria-busy="true"
      aria-label="Загрузка записей"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="surface-card flex flex-col justify-between p-4 space-y-4 animate-pulse motion-reduce:animate-none"
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex gap-1.5">
                <div className="h-5 w-14 rounded-md bg-muted" />
                <div className="h-5 w-16 rounded-md bg-muted" />
              </div>
              <div className="h-3.5 w-12 rounded bg-muted" />
            </div>
            <div className="h-4 w-3/4 rounded bg-muted" />
            <div className="space-y-2 rounded-lg border border-border/60 bg-muted/40 p-3">
              <div className="h-3 w-full rounded bg-muted" />
              <div className="h-3 w-5/6 rounded bg-muted" />
              <div className="h-3 w-2/3 rounded bg-muted" />
            </div>
          </div>
          <div className="flex items-center justify-between border-t border-border/60 pt-2.5">
            <div className="h-3 w-20 rounded bg-muted" />
            <div className="flex gap-1">
              <div className="h-7 w-7 rounded-md bg-muted" />
              <div className="h-7 w-7 rounded-md bg-muted" />
              <div className="h-7 w-7 rounded-md bg-muted" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
