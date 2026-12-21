# A request with a floor

What `sharedRequest` sends, and what each reader is handed, for a source that is no node of the chain (a subgraph). The floor is the block the app's last transaction was mined in, which the request names; a source that has not reached it is asked again once a second for a block's time (12 s), and its readers are kept waiting meanwhile. Each line says every sending (when, and the floor it named) and how it ended for each reader. With no transaction mined there is no floor to be behind, so only two of the sources are printed there. Printed by `requestTable.test.ts` from `requestModel.ts`.

## A transaction was mined in block 100

### The source has the block

- asked by one: sent 1x [0 s floor 100]; answered at 0 s by sending 1
- asked by two at once: sent 1x [0 s floor 100]; answered at 0 s by sending 1; answered at 0 s by sending 1
- asked by a second half a second later, nothing having happened: sent 1x [0 s floor 100]; answered at 0 s by sending 1; answered at 0.5 s by sending 1
- asked by a second half a second later, after a later transaction is mined: sent 4x [0 s floor 100 | 0.5 s floor 101 | 1.5 s floor 101 | 2.5 s floor 101]; answered at 0 s by sending 1; answered at 2.5 s by sending 4
- asked by a second half a second later, after one sent from elsewhere is found to have landed: sent 4x [0 s floor 100 | 0.5 s floor 101 | 1.5 s floor 101 | 2.5 s floor 101]; answered at 0 s by sending 1; answered at 2.5 s by sending 4
- asked by a second half a second later, after the chain is changed: sent 2x [0 s floor 100 | 0.5 s on the other chain no floor]; answered at 0 s by sending 1; answered at 0.5 s by sending 2
- asked by a second half a second later, after the chain is asked anew: sent 2x [0 s floor 100 | 0.5 s floor 100]; answered at 0 s by sending 1; answered at 0.5 s by sending 2
- asked by a second half a second later, after everything is read again, with no block named: sent 2x [0 s floor 100 | 0.5 s floor 100]; answered at 0 s by sending 1; answered at 0.5 s by sending 2

### The source reaches it after 0.75 s

- asked by one: sent 2x [0 s floor 100 | 1 s floor 100]; answered at 1 s by sending 2
- asked by two at once: sent 2x [0 s floor 100 | 1 s floor 100]; answered at 1 s by sending 2; answered at 1 s by sending 2
- asked by a second half a second later, nothing having happened: sent 2x [0 s floor 100 | 1 s floor 100]; answered at 1 s by sending 2; answered at 1 s by sending 2
- asked by a second half a second later, after a later transaction is mined: sent 6x [0 s floor 100 | 0.5 s floor 101 | 1 s floor 100 | 1.5 s floor 101 | 2.5 s floor 101 | 3.5 s floor 101]; answered at 1 s by sending 3; answered at 3.5 s by sending 6
- asked by a second half a second later, after one sent from elsewhere is found to have landed: sent 6x [0 s floor 100 | 0.5 s floor 101 | 1 s floor 100 | 1.5 s floor 101 | 2.5 s floor 101 | 3.5 s floor 101]; answered at 1 s by sending 3; answered at 3.5 s by sending 6
- asked by a second half a second later, after the chain is changed: sent 3x [0 s floor 100 | 0.5 s on the other chain no floor | 1 s floor 100]; answered at 1 s by sending 3; answered at 0.5 s by sending 2
- asked by a second half a second later, after the chain is asked anew: sent 4x [0 s floor 100 | 0.5 s floor 100 | 1 s floor 100 | 1.5 s floor 100]; answered at 1 s by sending 3; answered at 1.5 s by sending 4
- asked by a second half a second later, after everything is read again, with no block named: sent 4x [0 s floor 100 | 0.5 s floor 100 | 1 s floor 100 | 1.5 s floor 100]; answered at 1 s by sending 3; answered at 1.5 s by sending 4

### The source reaches it after 2.75 s

- asked by one: sent 4x [0 s floor 100 | 1 s floor 100 | 2 s floor 100 | 3 s floor 100]; answered at 3 s by sending 4
- asked by two at once: sent 4x [0 s floor 100 | 1 s floor 100 | 2 s floor 100 | 3 s floor 100]; answered at 3 s by sending 4; answered at 3 s by sending 4
- asked by a second half a second later, nothing having happened: sent 4x [0 s floor 100 | 1 s floor 100 | 2 s floor 100 | 3 s floor 100]; answered at 3 s by sending 4; answered at 3 s by sending 4
- asked by a second half a second later, after a later transaction is mined: sent 10x [0 s floor 100 | 0.5 s floor 101 | 1 s floor 100 | 1.5 s floor 101 | 2 s floor 100 | 2.5 s floor 101 | 3 s floor 100 | 3.5 s floor 101 | 4.5 s floor 101 | 5.5 s floor 101]; answered at 3 s by sending 7; answered at 5.5 s by sending 10
- asked by a second half a second later, after one sent from elsewhere is found to have landed: sent 10x [0 s floor 100 | 0.5 s floor 101 | 1 s floor 100 | 1.5 s floor 101 | 2 s floor 100 | 2.5 s floor 101 | 3 s floor 100 | 3.5 s floor 101 | 4.5 s floor 101 | 5.5 s floor 101]; answered at 3 s by sending 7; answered at 5.5 s by sending 10
- asked by a second half a second later, after the chain is changed: sent 5x [0 s floor 100 | 0.5 s on the other chain no floor | 1 s floor 100 | 2 s floor 100 | 3 s floor 100]; answered at 3 s by sending 5; answered at 0.5 s by sending 2
- asked by a second half a second later, after the chain is asked anew: sent 8x [0 s floor 100 | 0.5 s floor 100 | 1 s floor 100 | 1.5 s floor 100 | 2 s floor 100 | 2.5 s floor 100 | 3 s floor 100 | 3.5 s floor 100]; answered at 3 s by sending 7; answered at 3.5 s by sending 8
- asked by a second half a second later, after everything is read again, with no block named: sent 8x [0 s floor 100 | 0.5 s floor 100 | 1 s floor 100 | 1.5 s floor 100 | 2 s floor 100 | 2.5 s floor 100 | 3 s floor 100 | 3.5 s floor 100]; answered at 3 s by sending 7; answered at 3.5 s by sending 8

### The source reaches it after 11.75 s

- asked by one: sent 13x [0 s floor 100 | 1 s floor 100 | 2 s floor 100 | 3 s floor 100 | 4 s floor 100 | 5 s floor 100 | 6 s floor 100 | 7 s floor 100 | 8 s floor 100 | 9 s floor 100 | 10 s floor 100 | 11 s floor 100 | 12 s floor 100]; answered at 12 s by sending 13
- asked by two at once: sent 13x [0 s floor 100 | 1 s floor 100 | 2 s floor 100 | 3 s floor 100 | 4 s floor 100 | 5 s floor 100 | 6 s floor 100 | 7 s floor 100 | 8 s floor 100 | 9 s floor 100 | 10 s floor 100 | 11 s floor 100 | 12 s floor 100]; answered at 12 s by sending 13; answered at 12 s by sending 13
- asked by a second half a second later, nothing having happened: sent 13x [0 s floor 100 | 1 s floor 100 | 2 s floor 100 | 3 s floor 100 | 4 s floor 100 | 5 s floor 100 | 6 s floor 100 | 7 s floor 100 | 8 s floor 100 | 9 s floor 100 | 10 s floor 100 | 11 s floor 100 | 12 s floor 100]; answered at 12 s by sending 13; answered at 12 s by sending 13
- asked by a second half a second later, after a later transaction is mined: sent 26x [0 s floor 100 | 0.5 s floor 101 | 1 s floor 100 | 1.5 s floor 101 | 2 s floor 100 | 2.5 s floor 101 | 3 s floor 100 | 3.5 s floor 101 | 4 s floor 100 | 4.5 s floor 101 | 5 s floor 100 | 5.5 s floor 101 | 6 s floor 100 | 6.5 s floor 101 | 7 s floor 100 | 7.5 s floor 101 | 8 s floor 100 | 8.5 s floor 101 | 9 s floor 100 | 9.5 s floor 101 | 10 s floor 100 | 10.5 s floor 101 | 11 s floor 100 | 11.5 s floor 101 | 12 s floor 100 | 12.5 s floor 101]; answered at 12 s by sending 25; failed at 12.5 s: not reached
- asked by a second half a second later, after one sent from elsewhere is found to have landed: sent 26x [0 s floor 100 | 0.5 s floor 101 | 1 s floor 100 | 1.5 s floor 101 | 2 s floor 100 | 2.5 s floor 101 | 3 s floor 100 | 3.5 s floor 101 | 4 s floor 100 | 4.5 s floor 101 | 5 s floor 100 | 5.5 s floor 101 | 6 s floor 100 | 6.5 s floor 101 | 7 s floor 100 | 7.5 s floor 101 | 8 s floor 100 | 8.5 s floor 101 | 9 s floor 100 | 9.5 s floor 101 | 10 s floor 100 | 10.5 s floor 101 | 11 s floor 100 | 11.5 s floor 101 | 12 s floor 100 | 12.5 s floor 101]; answered at 12 s by sending 25; failed at 12.5 s: not reached
- asked by a second half a second later, after the chain is changed: sent 14x [0 s floor 100 | 0.5 s on the other chain no floor | 1 s floor 100 | 2 s floor 100 | 3 s floor 100 | 4 s floor 100 | 5 s floor 100 | 6 s floor 100 | 7 s floor 100 | 8 s floor 100 | 9 s floor 100 | 10 s floor 100 | 11 s floor 100 | 12 s floor 100]; answered at 12 s by sending 14; answered at 0.5 s by sending 2
- asked by a second half a second later, after the chain is asked anew: sent 26x [0 s floor 100 | 0.5 s floor 100 | 1 s floor 100 | 1.5 s floor 100 | 2 s floor 100 | 2.5 s floor 100 | 3 s floor 100 | 3.5 s floor 100 | 4 s floor 100 | 4.5 s floor 100 | 5 s floor 100 | 5.5 s floor 100 | 6 s floor 100 | 6.5 s floor 100 | 7 s floor 100 | 7.5 s floor 100 | 8 s floor 100 | 8.5 s floor 100 | 9 s floor 100 | 9.5 s floor 100 | 10 s floor 100 | 10.5 s floor 100 | 11 s floor 100 | 11.5 s floor 100 | 12 s floor 100 | 12.5 s floor 100]; answered at 12 s by sending 25; answered at 12.5 s by sending 26
- asked by a second half a second later, after everything is read again, with no block named: sent 26x [0 s floor 100 | 0.5 s floor 100 | 1 s floor 100 | 1.5 s floor 100 | 2 s floor 100 | 2.5 s floor 100 | 3 s floor 100 | 3.5 s floor 100 | 4 s floor 100 | 4.5 s floor 100 | 5 s floor 100 | 5.5 s floor 100 | 6 s floor 100 | 6.5 s floor 100 | 7 s floor 100 | 7.5 s floor 100 | 8 s floor 100 | 8.5 s floor 100 | 9 s floor 100 | 9.5 s floor 100 | 10 s floor 100 | 10.5 s floor 100 | 11 s floor 100 | 11.5 s floor 100 | 12 s floor 100 | 12.5 s floor 100]; answered at 12 s by sending 25; answered at 12.5 s by sending 26

### The source reaches it after 12.25 s

- asked by one: sent 13x [0 s floor 100 | 1 s floor 100 | 2 s floor 100 | 3 s floor 100 | 4 s floor 100 | 5 s floor 100 | 6 s floor 100 | 7 s floor 100 | 8 s floor 100 | 9 s floor 100 | 10 s floor 100 | 11 s floor 100 | 12 s floor 100]; failed at 12 s: not reached
- asked by two at once: sent 13x [0 s floor 100 | 1 s floor 100 | 2 s floor 100 | 3 s floor 100 | 4 s floor 100 | 5 s floor 100 | 6 s floor 100 | 7 s floor 100 | 8 s floor 100 | 9 s floor 100 | 10 s floor 100 | 11 s floor 100 | 12 s floor 100]; failed at 12 s: not reached; failed at 12 s: not reached
- asked by a second half a second later, nothing having happened: sent 13x [0 s floor 100 | 1 s floor 100 | 2 s floor 100 | 3 s floor 100 | 4 s floor 100 | 5 s floor 100 | 6 s floor 100 | 7 s floor 100 | 8 s floor 100 | 9 s floor 100 | 10 s floor 100 | 11 s floor 100 | 12 s floor 100]; failed at 12 s: not reached; failed at 12 s: not reached
- asked by a second half a second later, after a later transaction is mined: sent 26x [0 s floor 100 | 0.5 s floor 101 | 1 s floor 100 | 1.5 s floor 101 | 2 s floor 100 | 2.5 s floor 101 | 3 s floor 100 | 3.5 s floor 101 | 4 s floor 100 | 4.5 s floor 101 | 5 s floor 100 | 5.5 s floor 101 | 6 s floor 100 | 6.5 s floor 101 | 7 s floor 100 | 7.5 s floor 101 | 8 s floor 100 | 8.5 s floor 101 | 9 s floor 100 | 9.5 s floor 101 | 10 s floor 100 | 10.5 s floor 101 | 11 s floor 100 | 11.5 s floor 101 | 12 s floor 100 | 12.5 s floor 101]; failed at 12 s: not reached; failed at 12.5 s: not reached
- asked by a second half a second later, after one sent from elsewhere is found to have landed: sent 26x [0 s floor 100 | 0.5 s floor 101 | 1 s floor 100 | 1.5 s floor 101 | 2 s floor 100 | 2.5 s floor 101 | 3 s floor 100 | 3.5 s floor 101 | 4 s floor 100 | 4.5 s floor 101 | 5 s floor 100 | 5.5 s floor 101 | 6 s floor 100 | 6.5 s floor 101 | 7 s floor 100 | 7.5 s floor 101 | 8 s floor 100 | 8.5 s floor 101 | 9 s floor 100 | 9.5 s floor 101 | 10 s floor 100 | 10.5 s floor 101 | 11 s floor 100 | 11.5 s floor 101 | 12 s floor 100 | 12.5 s floor 101]; failed at 12 s: not reached; failed at 12.5 s: not reached
- asked by a second half a second later, after the chain is changed: sent 14x [0 s floor 100 | 0.5 s on the other chain no floor | 1 s floor 100 | 2 s floor 100 | 3 s floor 100 | 4 s floor 100 | 5 s floor 100 | 6 s floor 100 | 7 s floor 100 | 8 s floor 100 | 9 s floor 100 | 10 s floor 100 | 11 s floor 100 | 12 s floor 100]; failed at 12 s: not reached; answered at 0.5 s by sending 2
- asked by a second half a second later, after the chain is asked anew: sent 26x [0 s floor 100 | 0.5 s floor 100 | 1 s floor 100 | 1.5 s floor 100 | 2 s floor 100 | 2.5 s floor 100 | 3 s floor 100 | 3.5 s floor 100 | 4 s floor 100 | 4.5 s floor 100 | 5 s floor 100 | 5.5 s floor 100 | 6 s floor 100 | 6.5 s floor 100 | 7 s floor 100 | 7.5 s floor 100 | 8 s floor 100 | 8.5 s floor 100 | 9 s floor 100 | 9.5 s floor 100 | 10 s floor 100 | 10.5 s floor 100 | 11 s floor 100 | 11.5 s floor 100 | 12 s floor 100 | 12.5 s floor 100]; failed at 12 s: not reached; answered at 12.5 s by sending 26
- asked by a second half a second later, after everything is read again, with no block named: sent 26x [0 s floor 100 | 0.5 s floor 100 | 1 s floor 100 | 1.5 s floor 100 | 2 s floor 100 | 2.5 s floor 100 | 3 s floor 100 | 3.5 s floor 100 | 4 s floor 100 | 4.5 s floor 100 | 5 s floor 100 | 5.5 s floor 100 | 6 s floor 100 | 6.5 s floor 100 | 7 s floor 100 | 7.5 s floor 100 | 8 s floor 100 | 8.5 s floor 100 | 9 s floor 100 | 9.5 s floor 100 | 10 s floor 100 | 10.5 s floor 100 | 11 s floor 100 | 11.5 s floor 100 | 12 s floor 100 | 12.5 s floor 100]; failed at 12 s: not reached; answered at 12.5 s by sending 26

### The source never reaches it

- asked by one: sent 13x [0 s floor 100 | 1 s floor 100 | 2 s floor 100 | 3 s floor 100 | 4 s floor 100 | 5 s floor 100 | 6 s floor 100 | 7 s floor 100 | 8 s floor 100 | 9 s floor 100 | 10 s floor 100 | 11 s floor 100 | 12 s floor 100]; failed at 12 s: not reached
- asked by two at once: sent 13x [0 s floor 100 | 1 s floor 100 | 2 s floor 100 | 3 s floor 100 | 4 s floor 100 | 5 s floor 100 | 6 s floor 100 | 7 s floor 100 | 8 s floor 100 | 9 s floor 100 | 10 s floor 100 | 11 s floor 100 | 12 s floor 100]; failed at 12 s: not reached; failed at 12 s: not reached
- asked by a second half a second later, nothing having happened: sent 13x [0 s floor 100 | 1 s floor 100 | 2 s floor 100 | 3 s floor 100 | 4 s floor 100 | 5 s floor 100 | 6 s floor 100 | 7 s floor 100 | 8 s floor 100 | 9 s floor 100 | 10 s floor 100 | 11 s floor 100 | 12 s floor 100]; failed at 12 s: not reached; failed at 12 s: not reached
- asked by a second half a second later, after a later transaction is mined: sent 26x [0 s floor 100 | 0.5 s floor 101 | 1 s floor 100 | 1.5 s floor 101 | 2 s floor 100 | 2.5 s floor 101 | 3 s floor 100 | 3.5 s floor 101 | 4 s floor 100 | 4.5 s floor 101 | 5 s floor 100 | 5.5 s floor 101 | 6 s floor 100 | 6.5 s floor 101 | 7 s floor 100 | 7.5 s floor 101 | 8 s floor 100 | 8.5 s floor 101 | 9 s floor 100 | 9.5 s floor 101 | 10 s floor 100 | 10.5 s floor 101 | 11 s floor 100 | 11.5 s floor 101 | 12 s floor 100 | 12.5 s floor 101]; failed at 12 s: not reached; failed at 12.5 s: not reached
- asked by a second half a second later, after one sent from elsewhere is found to have landed: sent 26x [0 s floor 100 | 0.5 s floor 101 | 1 s floor 100 | 1.5 s floor 101 | 2 s floor 100 | 2.5 s floor 101 | 3 s floor 100 | 3.5 s floor 101 | 4 s floor 100 | 4.5 s floor 101 | 5 s floor 100 | 5.5 s floor 101 | 6 s floor 100 | 6.5 s floor 101 | 7 s floor 100 | 7.5 s floor 101 | 8 s floor 100 | 8.5 s floor 101 | 9 s floor 100 | 9.5 s floor 101 | 10 s floor 100 | 10.5 s floor 101 | 11 s floor 100 | 11.5 s floor 101 | 12 s floor 100 | 12.5 s floor 101]; failed at 12 s: not reached; failed at 12.5 s: not reached
- asked by a second half a second later, after the chain is changed: sent 14x [0 s floor 100 | 0.5 s on the other chain no floor | 1 s floor 100 | 2 s floor 100 | 3 s floor 100 | 4 s floor 100 | 5 s floor 100 | 6 s floor 100 | 7 s floor 100 | 8 s floor 100 | 9 s floor 100 | 10 s floor 100 | 11 s floor 100 | 12 s floor 100]; failed at 12 s: not reached; answered at 0.5 s by sending 2
- asked by a second half a second later, after the chain is asked anew: sent 26x [0 s floor 100 | 0.5 s floor 100 | 1 s floor 100 | 1.5 s floor 100 | 2 s floor 100 | 2.5 s floor 100 | 3 s floor 100 | 3.5 s floor 100 | 4 s floor 100 | 4.5 s floor 100 | 5 s floor 100 | 5.5 s floor 100 | 6 s floor 100 | 6.5 s floor 100 | 7 s floor 100 | 7.5 s floor 100 | 8 s floor 100 | 8.5 s floor 100 | 9 s floor 100 | 9.5 s floor 100 | 10 s floor 100 | 10.5 s floor 100 | 11 s floor 100 | 11.5 s floor 100 | 12 s floor 100 | 12.5 s floor 100]; failed at 12 s: not reached; failed at 12.5 s: not reached
- asked by a second half a second later, after everything is read again, with no block named: sent 26x [0 s floor 100 | 0.5 s floor 100 | 1 s floor 100 | 1.5 s floor 100 | 2 s floor 100 | 2.5 s floor 100 | 3 s floor 100 | 3.5 s floor 100 | 4 s floor 100 | 4.5 s floor 100 | 5 s floor 100 | 5.5 s floor 100 | 6 s floor 100 | 6.5 s floor 100 | 7 s floor 100 | 7.5 s floor 100 | 8 s floor 100 | 8.5 s floor 100 | 9 s floor 100 | 9.5 s floor 100 | 10 s floor 100 | 10.5 s floor 100 | 11 s floor 100 | 11.5 s floor 100 | 12 s floor 100 | 12.5 s floor 100]; failed at 12 s: not reached; failed at 12.5 s: not reached

### The source fails for another reason

- asked by one: sent 1x [0 s floor 100]; failed at 0 s: another reason
- asked by two at once: sent 1x [0 s floor 100]; failed at 0 s: another reason; failed at 0 s: another reason
- asked by a second half a second later, nothing having happened: sent 2x [0 s floor 100 | 0.5 s floor 100]; failed at 0 s: another reason; failed at 0.5 s: another reason
- asked by a second half a second later, after a later transaction is mined: sent 4x [0 s floor 100 | 0.5 s floor 101 | 1.5 s floor 101 | 2.5 s floor 101]; failed at 0 s: another reason; failed at 2.5 s: another reason
- asked by a second half a second later, after one sent from elsewhere is found to have landed: sent 4x [0 s floor 100 | 0.5 s floor 101 | 1.5 s floor 101 | 2.5 s floor 101]; failed at 0 s: another reason; failed at 2.5 s: another reason
- asked by a second half a second later, after the chain is changed: sent 2x [0 s floor 100 | 0.5 s on the other chain no floor]; failed at 0 s: another reason; failed at 0.5 s: another reason
- asked by a second half a second later, after the chain is asked anew: sent 2x [0 s floor 100 | 0.5 s floor 100]; failed at 0 s: another reason; failed at 0.5 s: another reason
- asked by a second half a second later, after everything is read again, with no block named: sent 2x [0 s floor 100 | 0.5 s floor 100]; failed at 0 s: another reason; failed at 0.5 s: another reason

### The source reaches it after 0.75 s, then fails for another reason

- asked by one: sent 2x [0 s floor 100 | 1 s floor 100]; failed at 1 s: another reason
- asked by two at once: sent 2x [0 s floor 100 | 1 s floor 100]; failed at 1 s: another reason; failed at 1 s: another reason
- asked by a second half a second later, nothing having happened: sent 2x [0 s floor 100 | 1 s floor 100]; failed at 1 s: another reason; failed at 1 s: another reason
- asked by a second half a second later, after a later transaction is mined: sent 6x [0 s floor 100 | 0.5 s floor 101 | 1 s floor 100 | 1.5 s floor 101 | 2.5 s floor 101 | 3.5 s floor 101]; failed at 1 s: another reason; failed at 3.5 s: another reason
- asked by a second half a second later, after one sent from elsewhere is found to have landed: sent 6x [0 s floor 100 | 0.5 s floor 101 | 1 s floor 100 | 1.5 s floor 101 | 2.5 s floor 101 | 3.5 s floor 101]; failed at 1 s: another reason; failed at 3.5 s: another reason
- asked by a second half a second later, after the chain is changed: sent 3x [0 s floor 100 | 0.5 s on the other chain no floor | 1 s floor 100]; failed at 1 s: another reason; failed at 0.5 s: another reason
- asked by a second half a second later, after the chain is asked anew: sent 4x [0 s floor 100 | 0.5 s floor 100 | 1 s floor 100 | 1.5 s floor 100]; failed at 1 s: another reason; failed at 1.5 s: another reason
- asked by a second half a second later, after everything is read again, with no block named: sent 4x [0 s floor 100 | 0.5 s floor 100 | 1 s floor 100 | 1.5 s floor 100]; failed at 1 s: another reason; failed at 1.5 s: another reason

## No transaction was mined

### The source has the block

- asked by one: sent 1x [0 s no floor]; answered at 0 s by sending 1
- asked by two at once: sent 1x [0 s no floor]; answered at 0 s by sending 1; answered at 0 s by sending 1
- asked by a second half a second later, nothing having happened: sent 1x [0 s no floor]; answered at 0 s by sending 1; answered at 0.5 s by sending 1
- asked by a second half a second later, after a later transaction is mined: sent 4x [0 s no floor | 0.5 s floor 101 | 1.5 s floor 101 | 2.5 s floor 101]; answered at 0 s by sending 1; answered at 2.5 s by sending 4
- asked by a second half a second later, after one sent from elsewhere is found to have landed: sent 4x [0 s no floor | 0.5 s floor 101 | 1.5 s floor 101 | 2.5 s floor 101]; answered at 0 s by sending 1; answered at 2.5 s by sending 4
- asked by a second half a second later, after the chain is changed: sent 2x [0 s no floor | 0.5 s on the other chain no floor]; answered at 0 s by sending 1; answered at 0.5 s by sending 2
- asked by a second half a second later, after the chain is asked anew: sent 2x [0 s no floor | 0.5 s no floor]; answered at 0 s by sending 1; answered at 0.5 s by sending 2
- asked by a second half a second later, after everything is read again, with no block named: sent 2x [0 s no floor | 0.5 s no floor]; answered at 0 s by sending 1; answered at 0.5 s by sending 2

### The source fails for another reason

- asked by one: sent 1x [0 s no floor]; failed at 0 s: another reason
- asked by two at once: sent 1x [0 s no floor]; failed at 0 s: another reason; failed at 0 s: another reason
- asked by a second half a second later, nothing having happened: sent 2x [0 s no floor | 0.5 s no floor]; failed at 0 s: another reason; failed at 0.5 s: another reason
- asked by a second half a second later, after a later transaction is mined: sent 4x [0 s no floor | 0.5 s floor 101 | 1.5 s floor 101 | 2.5 s floor 101]; failed at 0 s: another reason; failed at 2.5 s: another reason
- asked by a second half a second later, after one sent from elsewhere is found to have landed: sent 4x [0 s no floor | 0.5 s floor 101 | 1.5 s floor 101 | 2.5 s floor 101]; failed at 0 s: another reason; failed at 2.5 s: another reason
- asked by a second half a second later, after the chain is changed: sent 2x [0 s no floor | 0.5 s on the other chain no floor]; failed at 0 s: another reason; failed at 0.5 s: another reason
- asked by a second half a second later, after the chain is asked anew: sent 2x [0 s no floor | 0.5 s no floor]; failed at 0 s: another reason; failed at 0.5 s: another reason
- asked by a second half a second later, after everything is read again, with no block named: sent 2x [0 s no floor | 0.5 s no floor]; failed at 0 s: another reason; failed at 0.5 s: another reason
