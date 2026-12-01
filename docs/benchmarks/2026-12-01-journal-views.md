# Journal views, December 1, 2026

Day switches and keystrokes in the ledger journal and the Page, Stream and Month
views that replace it. Both builds opened the same workspace of 1,500 journal
days with two paragraphs each.

Production Vite build, headless Chrome at 1440 by 900, in-memory bridge, on a
developer laptop with other work running (load average about 3). This is not
the reference hardware. A day switch is the time from the route change to the
first task after React and the editor finish. It covers 108 switches among six
days. A key sample runs from keydown to the task after the next frame, over 60
keys. Ranges span repeated runs.

| View | DOM nodes | Switch P50 | Switch P95 | Switch max | Key P50 | Key P95 |
| --- | --- | --- | --- | --- | --- | --- |
| Ledger (before) | 11,519 | 22.7 to 28.4 ms | 30.1 to 50.9 ms | 105.8 ms | 4.7 to 5.7 ms | 12.6 to 13.5 ms |
| Page | 687 | 4.7 to 6.5 ms | 6.0 to 8.2 ms | 13.5 ms | 2.1 to 2.5 ms | 3.0 to 9.7 ms |
| Stream | 877 | 6.7 to 8.6 ms | 9.7 to 15.7 ms | 20.9 ms | 4.4 to 4.5 ms | 5.3 to 9.5 ms |
| Month | 808 | 5.5 to 6.4 ms | 7.4 to 8.9 ms | 11.1 ms | 2.2 to 2.6 ms | 4.3 to 11.0 ms |

The Stream row was measured with 12 items per range. Page and Month were
measured across the builds of this change. The first two keys after a cold
start of the process took 30 to 42 ms in Page, and 16 to 18 ms in the ledger.

## Decision

Stream misses the 8 ms P95 switch budget on this
machine. A switch there swaps the editor's note, changes the height of two days
and corrects the scroll position, which forces layout twice. It stays below the
ledger it replaces, and it does not mount an editor, read the database or call
the bridge on the switch path. Page, the default view, is at the budget's edge.
Reducing the second layout in Stream is open work before the budget can be met.

Two costs that grew with the journal were removed. The note for a day comes
from an index instead of a scan over every entry, and the stream no longer
sorts every entry on each switch.
