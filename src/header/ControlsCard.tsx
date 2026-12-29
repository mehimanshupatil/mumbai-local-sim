import { Popover } from '@base-ui/react/popover'
import { QuestionIcon } from '@phosphor-icons/react'
import { IS_COARSE_POINTER } from '../scene/config'
import { useTour } from '../tour/tour-state'

type Row = [keys: string, what: string]

const LOOK: Row[] = IS_COARSE_POINTER
  ? [
      ['Drag', 'move over the map'],
      ['Two fingers', 'turn and tilt'],
      ['Pinch', 'zoom'],
    ]
  : [
      ['Drag', 'move over the map'],
      ['Right-drag', 'turn and tilt'],
      ['Scroll', 'zoom'],
    ]

const GROUPS: { title: string; rows: Row[] }[] = [
  { title: 'Looking around', rows: LOOK },
  {
    title: 'Getting about',
    rows: [
      ['/', 'go to a station or train'],
      ['Clock', 'set the time of day'],
      ['Route', 'every station and train; tap one to go there'],
    ],
  },
  {
    title: 'Riding a train',
    rows: [
      ['C', 'change view: chase, cab, windows, side, orbit'],
      ['H', 'fold the ticket away'],
      ['Drag', 'turn round the train, or look about'],
      ['Esc', 'stop riding'],
    ],
  },
]

/** The "?" beside the settings (#236): every control and key, and the tour again. */
export function ControlsCard() {
  const start = useTour((s) => s.start)
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label="Controls"
        title="Controls"
        data-tour="help"
        className="focus-ring press grid size-11 place-items-center rounded-board bg-surface text-title text-ink shadow-board ring-1 ring-line data-popup-open:bg-ink data-popup-open:text-surface"
      >
        <QuestionIcon aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={8} align="end" className="z-30 outline-none">
          <Popover.Popup className="w-80 origin-(--transform-origin) rounded-board bg-surface p-3 font-sans text-ink shadow-pop ring-1 ring-line outline-none transition-[scale,opacity] duration-150 ease-(--ease-out-strong) data-ending-style:scale-[0.97] data-ending-style:opacity-0 data-starting-style:scale-[0.97] data-starting-style:opacity-0 motion-reduce:transition-none">
            <Popover.Title className="text-sub font-extrabold">Controls</Popover.Title>
            {GROUPS.map((g) => (
              <section key={g.title} className="mt-3">
                <h3 className="text-caption font-bold tracking-wide text-muted uppercase">{g.title}</h3>
                <dl className="mt-1 grid grid-cols-[5.5rem_1fr] items-baseline gap-x-3 gap-y-1.5">
                  {g.rows.map(([k, what]) => (
                    <div key={k + what} className="contents">
                      <dt>
                        <kbd className="inline-block min-w-6 rounded-key px-1.5 py-0.5 text-center font-sans text-caption font-bold ring-1 ring-line">{k}</kbd>
                      </dt>
                      <dd className="text-body">{what}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
            <Popover.Close
              onClick={start}
              className="focus-ring press mt-4 h-9 w-full rounded-key bg-ink text-row font-bold text-surface"
            >
              Show me round
            </Popover.Close>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
