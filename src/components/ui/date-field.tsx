"use client"

// DD/MM/YYYY date field (Dhaka-shop convention). Drop-in for
// <Input type="date">: value is ISO (YYYY-MM-DD) and onChange emits the SAME
// `{ target: { value } }` event shape, so existing `e.target.value` handlers
// keep working untouched. Display uses a calendar popover instead of the
// browser's locale-driven native picker (which showed US MM/DD/YYYY).
import * as React from "react"
import { format, isValid, parseISO } from "date-fns"
import { CalendarIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

type ChangeEvent = { target: { value: string } }

type Props = {
  value?: string
  onChange?: (e: ChangeEvent) => void
  min?: string
  max?: string
  disabled?: boolean
  autoFocus?: boolean
  className?: string
  placeholder?: string
  id?: string
  "aria-label"?: string
  title?: string
}

const parse = (s?: string) => {
  if (!s) return undefined
  const d = parseISO(s)
  return isValid(d) ? d : undefined
}

export function DateField({
  value,
  onChange,
  min,
  max,
  disabled,
  autoFocus,
  className,
  placeholder = "DD/MM/YYYY",
  id,
  ...aria
}: Props) {
  const [open, setOpen] = React.useState(false)
  const selected = React.useMemo(() => parse(value), [value])
  const minDate = React.useMemo(() => parse(min), [min])
  const maxDate = React.useMemo(() => parse(max), [max])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          id={id}
          variant="outline"
          disabled={disabled}
          autoFocus={autoFocus}
          aria-label={aria["aria-label"]}
          title={aria.title}
          className={cn(
            "h-9 w-full justify-start gap-2 px-3 text-left font-normal",
            !selected && "text-muted-foreground",
            className
          )}
        >
          <CalendarIcon className="size-4 shrink-0 opacity-70" aria-hidden="true" />
          <span className="tabular-nums">{selected ? format(selected, "dd/MM/yyyy") : placeholder}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={selected}
          onSelect={(d) => {
            if (d) {
              onChange?.({ target: { value: format(d, "yyyy-MM-dd") } })
              setOpen(false)
            }
          }}
          disabled={(d) =>
            (minDate ? d < minDate : false) || (maxDate ? d > maxDate : false)
          }
        />
      </PopoverContent>
    </Popover>
  )
}
