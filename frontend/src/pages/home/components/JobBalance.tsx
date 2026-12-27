const AMOUNTS = [
  { label: 'Approved', amount: '$1,840.00', dot: 'bg-slate-400 dark:bg-slate-500' },
  { label: 'Paid by check', amount: '$900.00', dot: 'bg-emerald-600 dark:bg-emerald-400' },
  { label: 'Still owed', amount: '$940.00', dot: 'bg-blue-600 dark:bg-blue-400' },
];

/** The sample job in three amounts. They are the ones on the screens above it. */
export default function JobBalance() {
  return (
    <div className="mx-auto mt-12 max-w-4xl rounded-2xl border border-border bg-background p-5 sm:p-7">
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {AMOUNTS.map(({ label, amount, dot }, index) => (
          <div key={label} className="flex items-baseline justify-between gap-4 sm:block">
            <dt className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <span aria-hidden="true" className={`size-2.5 rounded-full ${dot}`} />
              {label}
            </dt>
            <dd className={`font-bold tabular-nums tracking-tight sm:mt-1 ${index === 2 ? 'text-2xl text-blue-700 sm:text-3xl dark:text-blue-300' : 'text-xl text-foreground sm:text-3xl'}`}>{amount}</dd>
          </div>
        ))}
      </dl>
      <div aria-hidden="true" className="mt-5 flex h-3 gap-1">
        <span className="rounded-l-full bg-emerald-600 dark:bg-emerald-400" style={{ width: `${(900 / 1840) * 100}%` }} />
        <span className="flex-1 rounded-r-full bg-blue-600 dark:bg-blue-400" />
      </div>
    </div>
  );
}
