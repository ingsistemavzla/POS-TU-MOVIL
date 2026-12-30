import * as React from "react"

import { cn } from "@/lib/utils"

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    const hasWhiteText = className?.includes('!text-white') || className?.includes('text-white') || className?.includes('glass-input') || props.style?.color === '#ffffff';
    // Campos con bg-background propio conservan su superficie; no forzar texto claro ni foco oscuro.
    const hasOwnLightBackground = Boolean(className && /(^|\s)bg-background(\/\d+)?(\s|$)/.test(className));
    const applyDarkFieldContrast = !hasWhiteText && !hasOwnLightBackground;
    
    return (
      <input
        type={type}
        className={cn(
          "flex h-10 w-full rounded-md border border-transparent bg-muted/20 px-3 py-2 text-base ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/50 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm transition-all duration-300",
          applyDarkFieldContrast ? "ui-field" : "",
          // El tema visual es oscuro, pero :root conserva tokens claros y <html> no usa .dark.
          // bg-background en focus pinta el campo casi blanco y el texto heredado (blanco) desaparece.
          applyDarkFieldContrast
            ? "text-zinc-200 caret-zinc-200 placeholder:text-zinc-400 focus-visible:bg-[rgba(17,24,39,0.8)] focus-visible:border-primary/60 read-only:bg-muted/10 read-only:text-zinc-400 aria-invalid:border-destructive"
            : "",
          hasWhiteText ? "ui-field" : "",
          className
        )}
        style={{
          ...(props.style || {}),
          ...(hasWhiteText ? { color: '#ffffff' } : {})
        }}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

export { Input }
