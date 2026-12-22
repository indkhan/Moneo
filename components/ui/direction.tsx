export function DirectionToggle({ defaultValue = "out", labels = ["Money out", "Money in"], className }: { defaultValue?: "out" | "in"; labels?: [string, string]; className?: string }) {
  return <fieldset className={`grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 ${className ?? ""}`}><legend className="sr-only">Direction</legend>
    {(["out", "in"] as const).map((value, index) => <label key={value} className="relative grid h-9 cursor-pointer place-items-center rounded-md text-sm text-muted-foreground has-checked:bg-card has-checked:font-medium has-checked:text-foreground has-checked:shadow-sm has-focus-visible:outline-2">
      <input type="radio" name="direction" value={value} defaultChecked={value === defaultValue} className="absolute inset-0 cursor-pointer opacity-0" />{labels[index]}</label>)}
  </fieldset>;
}
