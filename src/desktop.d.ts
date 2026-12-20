interface WidgetStyle { opacity: number; locked: boolean; minimal: boolean }
interface DesktopBridge {
  version?: string
  calendar?: boolean
  showCalendar?(): Promise<void>
  widgetStyle?(patch?: Partial<WidgetStyle>): Promise<WidgetStyle>
  kind: 'main' | 'widget'
  showWidget(): Promise<void>
  showMain(): Promise<void>
  openConnectionSettings(): Promise<void>
  getPinned(): Promise<boolean>
  getWidgetView(userId: number): Promise<string | null>
  setWidgetView(userId: number, view: string): Promise<void>
  setPinned(value: boolean): Promise<boolean>
  setReminders?(items: { id: number; at: number; body: string }[]): Promise<boolean>
  notify(title: string, body: string): Promise<boolean>
  minimize(): Promise<void>
  closeWidget(): Promise<void>
  onQuickAdd(callback: () => void): () => void
}

interface Window {
  desktop?: DesktopBridge
}
