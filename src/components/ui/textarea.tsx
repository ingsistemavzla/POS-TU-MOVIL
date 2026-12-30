import * as React from "react"

import { cn } from "@/lib/utils"

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => {
    const hasOwnLightBackground = Boolean(className && /(^|\s)bg-background(\/\d+)?(\s|$)/.test(className));

    return (
      <textarea
        className={cn(
          "flex min-h-[80px] w-full rounded-md border border-transparent bg-muted/20 px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/50 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 transition-all duration-300",
          hasOwnLightBackground
            ? ""
            : "ui-field text-zinc-200 caret-zinc-200 placeholder:text-zinc-400 focus-visible:bg-[rgba(17,24,39,0.8)] focus-visible:border-primary/60 read-only:bg-muted/10 read-only:text-zinc-400 aria-invalid:border-destructive",
          className
        )}
        ref={ref}
        {...props}
      />
    )
  }
)
Textarea.displayName = "Textarea"

export { Textarea }
