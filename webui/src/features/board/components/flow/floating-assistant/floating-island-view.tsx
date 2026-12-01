import type { KeyboardEvent, ReactNode } from "react"
import TextareaAutosize from "react-textarea-autosize"
import { SparklesIcon } from "@/components/icons"
import { ThinkingIndicator } from "@/components/animations/thinking-indicator"
import { cn } from "@/lib/utils"
import { useCopy } from "@/i18n"
import { floatingAssistantFrame } from "@/features/agent/components/chat/floating-assistant-frame"


export interface FloatingIslandViewProps {
  input: string
  setInput: (value: string) => void
  handleKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void
  isStreaming: boolean
  hasModel: boolean
  hasMessageContext: boolean
  hasActiveSurface: boolean
  onOpenFullSheet: () => void
  progress?: ReactNode
  attachment?: ReactNode
  settingsControl: ReactNode
  sendControl?: ReactNode
  notice?: string
  native?: boolean
}


/** Original DIM 0 floating composer; presentation shared by both runtimes. */
export function FloatingIslandView({
  input, setInput, handleKeyDown, isStreaming, hasModel, hasMessageContext,
  hasActiveSurface, onOpenFullSheet, progress, attachment, settingsControl,
  sendControl, notice, native = false,
}: FloatingIslandViewProps) {
  const { t } = useCopy()
  return (
    <div data-coachmark='ai-island' data-fit-edge={native ? "bottom" : undefined} aria-label={native ? t("Board assistant") : undefined}
      className={cn("absolute bottom-1 left-1/2 -translate-x-1/2 z-[60] w-[min(580px,calc(100vw-4rem))] pointer-events-auto flex-col gap-1.5", native ? "flex max-md:bottom-14 max-md:w-[calc(100%-1rem)]" : "hidden md:flex")}>
      <div className={floatingAssistantFrame(isStreaming)}>
        {progress}
        <div className='flex items-center gap-2 p-3'>
          <div className={cn(
            'flex flex-1 min-w-0 items-center gap-2',
            !hasModel && (native ? 'opacity-40' : 'pointer-events-none select-none opacity-40'),
          )}>
          {isStreaming ? (
            <button
              type='button'
              onClick={onOpenFullSheet}
              title={t('Open full chat')}
              aria-label={t('Open full chat')}
              className='inline-flex items-center shrink-0 rounded-md cursor-pointer transition hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary-foreground/30'
            >
              <ThinkingIndicator className='text-xs text-foreground/70' iconSize={14} />
            </button>
          ) : (
            <button
              type='button'
              onClick={onOpenFullSheet}
              title={t('Open full chat')}
              aria-label={t('Open full chat')}
              className='flex items-center justify-center rounded-md bg-gradient-to-br from-wiki-link to-secondary-foreground size-7 shrink-0 shadow-sm cursor-pointer transition hover:brightness-110 focus-visible:outline-none'
            >
              <SparklesIcon className='size-3.5 text-primary-foreground' weight='fill' />
            </button>
          )}
          <span className='text-xs font-mono px-2 py-0.5 rounded bg-secondary text-secondary-foreground shrink-0'>
            {hasActiveSurface ? "@page" : "@board"}
          </span>
          {hasMessageContext && (
            <span
              className='text-xs font-mono px-2 py-0.5 rounded bg-secondary/60 text-secondary-foreground/80 shrink-0'
              title={t('Selected nodes included as context')}
            >
              {t('· selected')}
            </span>
          )}
          <TextareaAutosize
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={hasModel ? t('Ask about this board, or give a task…') : t('Set a model key to start')}
            aria-label={native ? t('Ask this board') : undefined}
            minRows={1}
            maxRows={4}
            disabled={isStreaming || !hasModel}
            className='flex-1 min-w-0 bg-transparent text-sm outline-none resize-none py-1 placeholder:text-muted-foreground scrollbar-thin'
          />
          {sendControl ?? <span className='shrink-0 text-sm text-muted-foreground/70 font-mono px-1 select-none hidden sm:inline'>⌘↵</span>}
          </div>
          {attachment}
          {settingsControl}
        </div>
      </div>
      {notice && <p role="status" className="px-3 text-center text-xs text-muted-foreground">{notice}</p>}
      <p className='text-center text-[11px] text-muted-foreground/70 px-3'>
        {t('AI can make mistakes. Verify important details carefully.')}
      </p>
    </div>
  )
}
