import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { CancelPlainIcon, ExternalLinkIcon } from "@/components/icons"
import { MarkdownView } from "@/components/markdown/markdown-view"
import { cn } from "@/lib/utils"
import { trimText } from "@/lib/common"
import { useCopy } from "@/i18n"


/** Original right-floating answer card, independent of chat storage and execution. */
export function AnswerCardView({ messageId, text, precedingUserPrompt, onDismiss,
  onOpenFullSheet, actions, native = false }: {
  messageId: string
  text: string
  precedingUserPrompt?: string | null
  onDismiss: () => void
  onOpenFullSheet: () => void
  actions: ReactNode
  native?: boolean
}) {
  const { t } = useCopy()
  return (
    <div
      key={messageId}
      data-fit-edge={native ? "right" : undefined}
      data-assistant-answer={native ? "" : undefined}
      className={cn(
        "fixed top-20 right-4 z-[60] w-[380px] max-w-[calc(100vw-2rem)]",
        native ? "pointer-events-auto block max-md:top-16 max-md:max-h-[45vh] max-md:w-[calc(100vw-2rem)]" : "pointer-events-auto hidden md:block"
      )}
    >
      <div
        className={cn('absolute left-0 top-1/2 -translate-y-1/2 -translate-x-[calc(100%+8px)] flex flex-col items-center gap-1 p-1 bg-sidebar border border-sidebar-border rounded-lg shadow-md', native && 'max-md:hidden')}
        onClick={(e) => e.stopPropagation()}
      >
        {actions}
      </div>
      <div
        className={cn(
          "bg-sidebar border border-sidebar-border rounded-xl shadow-lg",
          "ring-2 ring-secondary-foreground/30",
          "animate-ring-blink",
          "flex flex-col max-h-[calc(100vh-10rem)] overflow-hidden", native && "max-md:max-h-[45vh]"
        )}
      >
        <div className='flex items-center justify-between gap-2 px-3 py-2 border-b border-sidebar-border/60'>
          <span
            className='text-xs text-muted-foreground font-mono truncate'
            title={precedingUserPrompt ?? undefined}
          >
            {precedingUserPrompt ? trimText(precedingUserPrompt, 60) : t("Answer")}
          </span>
          <div className='flex items-center gap-0.5 shrink-0'>
            <Button
              variant='ghost'
              size='icon'
              onClick={onOpenFullSheet}
              className='size-7 text-muted-foreground hover:text-foreground'
              title={t("Open full chat")}
              aria-label={t("Open full chat")}
            >
              <ExternalLinkIcon className='size-3.5' strokeWidth={2} />
            </Button>
            <Button
              variant='ghost'
              size='icon'
              onClick={onDismiss}
              className='size-7 text-muted-foreground hover:text-foreground'
              title={t("Dismiss")}
              aria-label={t("Dismiss")}
            >
              <CancelPlainIcon className='size-3.5' strokeWidth={2} />
            </Button>
          </div>
        </div>
        <div role={native ? 'log' : undefined} className='flex-1 min-h-0 overflow-y-auto scrollbar-thin px-4 py-3'>
          <MarkdownView content={text} />
        </div>
      </div>
    </div>
  )
}
