// What "now" is for the layer: the turn. What is asked in one go (a Retry's
// refreshes, a transaction's, the values a page shows as it comes to be
// shown) is asked in one turn, which ends with the microtasks queued in it,
// so a read, a head or an answer asked for or learnt in it is of the chain as
// it is now. Asking the chain anew a second time in a turn finds what the
// first ask began: one Retry over three values once asked for the head three
// times, and read them at three blocks.

let turn = 0;
let turnEnds = false;

/** The turn it is: the same number until the microtasks queued in it have run */
export function thisTurn(): number {
	if (!turnEnds) {
		turnEnds = true;
		queueMicrotask(() => {
			turn++;
			turnEnds = false;
		});
	}
	return turn;
}

/** Whether what was made in `made` (a turn `thisTurn` said) was made now */
export function inThisTurn(made: number): boolean {
	return made === thisTurn();
}
