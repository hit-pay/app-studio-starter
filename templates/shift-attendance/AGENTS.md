## Shifts and attendance

Who works when and where, who came, and the hours to pay.

- A shift is at most 16 hours and never overlaps another of the same person. Someone clocks in for their shift, or at a location without one. A swap moves a shift to someone else once it is approved.
- The timesheet is worked out from shifts and clock-ins, and kept nowhere. The first minutes of being late and the break are in `backend/src/lib/shifts.ts`.
- `manage`: plan, approve swaps, set pay, see the timesheet. Others see the schedule and clock themselves in.
