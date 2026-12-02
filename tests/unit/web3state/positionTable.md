# The block position, in a world of one block number

Every standing the position of a chain can be in when the chain has two blocks, `1a` and `1b`, of one number (so one is the other reorganised away), and one head is asked for at a time. Each standing is numbered, with the standing each event leads to: `+` where the event asks for the head, `!` where the newest block learnt (the floor) moves to another, which the block clock beats for once. A call and the chain asked anew come in the turn it is (what the app does in one go); every other event comes in a new turn, and `a turn ends` ends one with nothing else. `this turn`: the pin was asked for or learnt in the turn it is, so the chain asked anew keeps it. Printed by `positionTable.test.ts` from `positionModel.ts`; the test walks worlds of two and three numbers the same way, which are too long to print.

```text
1. no pin; floor none; learnt nothing
   call: +2 | chain asked anew: 1 | a turn ends: 1 | half a block: 1 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4! | mined 1a: 5! | mined 1b: 6! | left 1a: 1 | left 1b: 1

2. pin asked for, this turn, just learnt; floor none; learnt nothing
   call: 2 | chain asked anew: 2 | a turn ends: 7 | half a block: 8 | head answers 1st: 1a: 5! | head answers 1st: 1b: 6! | head fails 1st: 1 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 7 | left 1b: 7

3. pin at 1a, pushed, this turn, just learnt; floor 1a; learnt 1a
   call: 3 | chain asked anew: 3 | a turn ends: 13 | half a block: 14 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 13 | pushed 1b: 4! | mined 1a: 13 | mined 1b: 6! | left 1a: 15 | left 1b: 13

4. pin at 1b, pushed, this turn, just learnt; floor 1b; learnt 1b
   call: 4 | chain asked anew: 4 | a turn ends: 16 | half a block: 17 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 16 | mined 1a: 5! | mined 1b: 16 | left 1a: 16 | left 1b: 18

5. pin at 1a, this turn, just learnt; floor 1a; learnt 1a
   call: 5 | chain asked anew: 5 | a turn ends: 19 | half a block: 20 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 13 | pushed 1b: 4! | mined 1a: 19 | mined 1b: 6! | left 1a: 15 | left 1b: 19

6. pin at 1b, this turn, just learnt; floor 1b; learnt 1b
   call: 6 | chain asked anew: 6 | a turn ends: 21 | half a block: 22 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 16 | mined 1a: 5! | mined 1b: 21 | left 1a: 21 | left 1b: 18

7. pin asked for, just learnt; floor none; learnt nothing
   call: 7 | chain asked anew: 23 | a turn ends: 7 | half a block: 8 | head answers 1st: 1a: 5! | head answers 1st: 1b: 6! | head fails 1st: 1 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 7 | left 1b: 7

8. pin asked for, half a block old; floor none; learnt nothing
   call: 8 | chain asked anew: 23 | a turn ends: 8 | half a block: 24 | head answers 1st: 1a: 25! | head answers 1st: 1b: 26! | head fails 1st: 1 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 8 | left 1b: 8

9. pin at 1a, pushed, this turn, just learnt; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: 9 | chain asked anew: 9 | a turn ends: 27 | half a block: 28 | head answers 1st: 1a: 13 | head answers 1st: 1b: 29! | head fails 1st: 13 | pushed 1a: 27 | pushed 1b: 10! | mined 1a: 27 | mined 1b: 12! | left 1a: 30 | left 1b: 27

10. pin at 1b, pushed, this turn, just learnt; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: 10 | chain asked anew: 10 | a turn ends: 31 | half a block: 32 | head answers 1st: 1a: 33! | head answers 1st: 1b: 16 | head fails 1st: 16 | pushed 1a: 9! | pushed 1b: 31 | mined 1a: 11! | mined 1b: 31 | left 1a: 31 | left 1b: 34

11. pin at 1a, this turn, just learnt; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: 11 | chain asked anew: 11 | a turn ends: 35 | half a block: 36 | head answers 1st: 1a: 19 | head answers 1st: 1b: 29! | head fails 1st: 19 | pushed 1a: 27 | pushed 1b: 10! | mined 1a: 35 | mined 1b: 12! | left 1a: 30 | left 1b: 35

12. pin at 1b, this turn, just learnt; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: 12 | chain asked anew: 12 | a turn ends: 37 | half a block: 38 | head answers 1st: 1a: 33! | head answers 1st: 1b: 21 | head fails 1st: 21 | pushed 1a: 9! | pushed 1b: 31 | mined 1a: 11! | mined 1b: 37 | left 1a: 37 | left 1b: 34

13. pin at 1a, pushed, just learnt; floor 1a; learnt 1a
   call: 13 | chain asked anew: 13 | a turn ends: 13 | half a block: 14 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 13 | pushed 1b: 4! | mined 1a: 13 | mined 1b: 6! | left 1a: 15 | left 1b: 13

14. pin at 1a, pushed, half a block old; floor 1a; learnt 1a
   call: 14 | chain asked anew: 14 | a turn ends: 14 | half a block: 39 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 13 | pushed 1b: 4! | mined 1a: 14 | mined 1b: 6! | left 1a: 15 | left 1b: 14

15. no pin; floor none; learnt 1a
   call: +40 | chain asked anew: 15 | a turn ends: 15 | half a block: 15 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4! | mined 1a: 5! | mined 1b: 6! | left 1a: 15 | left 1b: 15

16. pin at 1b, pushed, just learnt; floor 1b; learnt 1b
   call: 16 | chain asked anew: 16 | a turn ends: 16 | half a block: 17 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 16 | mined 1a: 5! | mined 1b: 16 | left 1a: 16 | left 1b: 18

17. pin at 1b, pushed, half a block old; floor 1b; learnt 1b
   call: 17 | chain asked anew: 17 | a turn ends: 17 | half a block: 41 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 16 | mined 1a: 5! | mined 1b: 17 | left 1a: 17 | left 1b: 18

18. no pin; floor none; learnt 1b
   call: +42 | chain asked anew: 18 | a turn ends: 18 | half a block: 18 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4! | mined 1a: 5! | mined 1b: 6! | left 1a: 18 | left 1b: 18

19. pin at 1a, just learnt; floor 1a; learnt 1a
   call: 19 | chain asked anew: 33 | a turn ends: 19 | half a block: 20 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 13 | pushed 1b: 4! | mined 1a: 19 | mined 1b: 6! | left 1a: 15 | left 1b: 19

20. pin at 1a, half a block old; floor 1a; learnt 1a
   call: 20 | chain asked anew: 33 | a turn ends: 20 | half a block: 43 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 13 | pushed 1b: 4! | mined 1a: 20 | mined 1b: 6! | left 1a: 15 | left 1b: 20

21. pin at 1b, just learnt; floor 1b; learnt 1b
   call: 21 | chain asked anew: 29 | a turn ends: 21 | half a block: 22 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 16 | mined 1a: 5! | mined 1b: 21 | left 1a: 21 | left 1b: 18

22. pin at 1b, half a block old; floor 1b; learnt 1b
   call: 22 | chain asked anew: 29 | a turn ends: 22 | half a block: 44 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 16 | mined 1a: 5! | mined 1b: 22 | left 1a: 22 | left 1b: 18

23. no pin; floor none; learnt nothing; 1 head asked for by a pin since replaced
   call: +45 | chain asked anew: 23 | a turn ends: 23 | half a block: 23 | head answers 1st: 1a: 33! | head answers 1st: 1b: 29! | head fails 1st: 1 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 23 | left 1b: 23

24. pin asked for, a block old; floor none; learnt nothing
   call: +45 | chain asked anew: 23 | a turn ends: 24 | half a block: 24 | head answers 1st: 1a: 46! | head answers 1st: 1b: 47! | head fails 1st: 1 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 24 | left 1b: 24

25. pin at 1a, this turn, half a block old; floor 1a; learnt 1a
   call: 25 | chain asked anew: 25 | a turn ends: 20 | half a block: 43 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 13 | pushed 1b: 4! | mined 1a: 20 | mined 1b: 6! | left 1a: 15 | left 1b: 20

26. pin at 1b, this turn, half a block old; floor 1b; learnt 1b
   call: 26 | chain asked anew: 26 | a turn ends: 22 | half a block: 44 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 16 | mined 1a: 5! | mined 1b: 22 | left 1a: 22 | left 1b: 18

27. pin at 1a, pushed, just learnt; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: 27 | chain asked anew: 27 | a turn ends: 27 | half a block: 28 | head answers 1st: 1a: 13 | head answers 1st: 1b: 29! | head fails 1st: 13 | pushed 1a: 27 | pushed 1b: 10! | mined 1a: 27 | mined 1b: 12! | left 1a: 30 | left 1b: 27

28. pin at 1a, pushed, half a block old; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: 28 | chain asked anew: 28 | a turn ends: 28 | half a block: 48 | head answers 1st: 1a: 14 | head answers 1st: 1b: 29! | head fails 1st: 14 | pushed 1a: 27 | pushed 1b: 10! | mined 1a: 28 | mined 1b: 12! | left 1a: 30 | left 1b: 28

29. no pin; floor 1b; learnt 1b
   call: +49 | chain asked anew: 29 | a turn ends: 29 | half a block: 29 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4 | mined 1a: 5! | mined 1b: 29 | left 1a: 29 | left 1b: 18

30. no pin; floor none; learnt 1a; 1 head asked for by a pin since replaced
   call: +50 | chain asked anew: 30 | a turn ends: 30 | half a block: 30 | head answers 1st: 1a: 33! | head answers 1st: 1b: 29! | head fails 1st: 15 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 30 | left 1b: 30

31. pin at 1b, pushed, just learnt; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: 31 | chain asked anew: 31 | a turn ends: 31 | half a block: 32 | head answers 1st: 1a: 33! | head answers 1st: 1b: 16 | head fails 1st: 16 | pushed 1a: 9! | pushed 1b: 31 | mined 1a: 11! | mined 1b: 31 | left 1a: 31 | left 1b: 34

32. pin at 1b, pushed, half a block old; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: 32 | chain asked anew: 32 | a turn ends: 32 | half a block: 51 | head answers 1st: 1a: 33! | head answers 1st: 1b: 17 | head fails 1st: 17 | pushed 1a: 9! | pushed 1b: 31 | mined 1a: 11! | mined 1b: 32 | left 1a: 32 | left 1b: 34

33. no pin; floor 1a; learnt 1a
   call: +52 | chain asked anew: 33 | a turn ends: 33 | half a block: 33 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3 | pushed 1b: 4! | mined 1a: 33 | mined 1b: 6! | left 1a: 15 | left 1b: 33

34. no pin; floor none; learnt 1b; 1 head asked for by a pin since replaced
   call: +53 | chain asked anew: 34 | a turn ends: 34 | half a block: 34 | head answers 1st: 1a: 33! | head answers 1st: 1b: 29! | head fails 1st: 18 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 34 | left 1b: 34

35. pin at 1a, just learnt; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: 35 | chain asked anew: 54 | a turn ends: 35 | half a block: 36 | head answers 1st: 1a: 19 | head answers 1st: 1b: 29! | head fails 1st: 19 | pushed 1a: 27 | pushed 1b: 10! | mined 1a: 35 | mined 1b: 12! | left 1a: 30 | left 1b: 35

36. pin at 1a, half a block old; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: 36 | chain asked anew: 54 | a turn ends: 36 | half a block: 55 | head answers 1st: 1a: 20 | head answers 1st: 1b: 29! | head fails 1st: 20 | pushed 1a: 27 | pushed 1b: 10! | mined 1a: 36 | mined 1b: 12! | left 1a: 30 | left 1b: 36

37. pin at 1b, just learnt; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: 37 | chain asked anew: 56 | a turn ends: 37 | half a block: 38 | head answers 1st: 1a: 33! | head answers 1st: 1b: 21 | head fails 1st: 21 | pushed 1a: 9! | pushed 1b: 31 | mined 1a: 11! | mined 1b: 37 | left 1a: 37 | left 1b: 34

38. pin at 1b, half a block old; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: 38 | chain asked anew: 56 | a turn ends: 38 | half a block: 57 | head answers 1st: 1a: 33! | head answers 1st: 1b: 22 | head fails 1st: 22 | pushed 1a: 9! | pushed 1b: 31 | mined 1a: 11! | mined 1b: 38 | left 1a: 38 | left 1b: 34

39. pin at 1a, pushed, a block old; floor 1a; learnt 1a
   call: +52 | chain asked anew: 39 | a turn ends: 39 | half a block: 39 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 13 | pushed 1b: 4! | mined 1a: 39 | mined 1b: 6! | left 1a: 15 | left 1b: 39

40. pin asked for, this turn, just learnt; floor none; learnt 1a
   call: 40 | chain asked anew: 40 | a turn ends: 58 | half a block: 59 | head answers 1st: 1a: 5! | head answers 1st: 1b: 6! | head fails 1st: 15 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 58 | left 1b: 58

41. pin at 1b, pushed, a block old; floor 1b; learnt 1b
   call: +49 | chain asked anew: 41 | a turn ends: 41 | half a block: 41 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 16 | mined 1a: 5! | mined 1b: 41 | left 1a: 41 | left 1b: 18

42. pin asked for, this turn, just learnt; floor none; learnt 1b
   call: 42 | chain asked anew: 42 | a turn ends: 60 | half a block: 61 | head answers 1st: 1a: 5! | head answers 1st: 1b: 6! | head fails 1st: 18 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 60 | left 1b: 60

43. pin at 1a, a block old; floor 1a; learnt 1a
   call: +52 | chain asked anew: 33 | a turn ends: 43 | half a block: 43 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 13 | pushed 1b: 4! | mined 1a: 43 | mined 1b: 6! | left 1a: 15 | left 1b: 43

44. pin at 1b, a block old; floor 1b; learnt 1b
   call: +49 | chain asked anew: 29 | a turn ends: 44 | half a block: 44 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 16 | mined 1a: 5! | mined 1b: 44 | left 1a: 44 | left 1b: 18

45. pin asked for, this turn, just learnt; floor none; learnt nothing; 1 head asked for by a pin since replaced
   call: 45 | chain asked anew: 45 | a turn ends: 62 | half a block: 63 | head answers 1st: 1a: 64! | head answers 1st: 1b: 65! | head fails 1st: 7 | pushed 1a: 66! | pushed 1b: 67! | mined 1a: 68! | mined 1b: 69! | left 1a: 62 | left 1b: 62

46. pin at 1a, this turn, a block old; floor 1a; learnt 1a
   call: +52 | chain asked anew: 46 | a turn ends: 43 | half a block: 43 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 13 | pushed 1b: 4! | mined 1a: 43 | mined 1b: 6! | left 1a: 15 | left 1b: 43

47. pin at 1b, this turn, a block old; floor 1b; learnt 1b
   call: +49 | chain asked anew: 47 | a turn ends: 44 | half a block: 44 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 16 | mined 1a: 5! | mined 1b: 44 | left 1a: 44 | left 1b: 18

48. pin at 1a, pushed, a block old; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: +70 | chain asked anew: 48 | a turn ends: 48 | half a block: 48 | head answers 1st: 1a: 39 | head answers 1st: 1b: 29! | head fails 1st: 39 | pushed 1a: 27 | pushed 1b: 10! | mined 1a: 48 | mined 1b: 12! | left 1a: 30 | left 1b: 48

49. pin asked for, this turn, just learnt; floor 1b; learnt 1b
   call: 49 | chain asked anew: 49 | a turn ends: 65 | half a block: 71 | head answers 1st: 1a: 5! | head answers 1st: 1b: 6 | head fails 1st: 29 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 11! | mined 1b: 65 | left 1a: 65 | left 1b: 60

50. pin asked for, this turn, just learnt; floor none; learnt 1a; 1 head asked for by a pin since replaced
   call: 50 | chain asked anew: 50 | a turn ends: 72 | half a block: 73 | head answers 1st: 1a: 64! | head answers 1st: 1b: 65! | head fails 1st: 58 | pushed 1a: 66! | pushed 1b: 67! | mined 1a: 68! | mined 1b: 69! | left 1a: 72 | left 1b: 72

51. pin at 1b, pushed, a block old; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: +74 | chain asked anew: 51 | a turn ends: 51 | half a block: 51 | head answers 1st: 1a: 33! | head answers 1st: 1b: 41 | head fails 1st: 41 | pushed 1a: 9! | pushed 1b: 31 | mined 1a: 11! | mined 1b: 51 | left 1a: 51 | left 1b: 34

52. pin asked for, this turn, just learnt; floor 1a; learnt 1a
   call: 52 | chain asked anew: 52 | a turn ends: 64 | half a block: 75 | head answers 1st: 1a: 5 | head answers 1st: 1b: 6! | head fails 1st: 33 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 64 | mined 1b: 12! | left 1a: 58 | left 1b: 64

53. pin asked for, this turn, just learnt; floor none; learnt 1b; 1 head asked for by a pin since replaced
   call: 53 | chain asked anew: 53 | a turn ends: 76 | half a block: 77 | head answers 1st: 1a: 64! | head answers 1st: 1b: 65! | head fails 1st: 60 | pushed 1a: 66! | pushed 1b: 67! | mined 1a: 68! | mined 1b: 69! | left 1a: 76 | left 1b: 76

54. no pin; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: +70 | chain asked anew: 54 | a turn ends: 54 | half a block: 54 | head answers 1st: 1a: 33 | head answers 1st: 1b: 29! | head fails 1st: 33 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 54 | mined 1b: 12! | left 1a: 30 | left 1b: 54

55. pin at 1a, a block old; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: +70 | chain asked anew: 54 | a turn ends: 55 | half a block: 55 | head answers 1st: 1a: 43 | head answers 1st: 1b: 29! | head fails 1st: 43 | pushed 1a: 27 | pushed 1b: 10! | mined 1a: 55 | mined 1b: 12! | left 1a: 30 | left 1b: 55

56. no pin; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: +74 | chain asked anew: 56 | a turn ends: 56 | half a block: 56 | head answers 1st: 1a: 33! | head answers 1st: 1b: 29 | head fails 1st: 29 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 11! | mined 1b: 56 | left 1a: 56 | left 1b: 34

57. pin at 1b, a block old; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: +74 | chain asked anew: 56 | a turn ends: 57 | half a block: 57 | head answers 1st: 1a: 33! | head answers 1st: 1b: 44 | head fails 1st: 44 | pushed 1a: 9! | pushed 1b: 31 | mined 1a: 11! | mined 1b: 57 | left 1a: 57 | left 1b: 34

58. pin asked for, just learnt; floor none; learnt 1a
   call: 58 | chain asked anew: 30 | a turn ends: 58 | half a block: 59 | head answers 1st: 1a: 5! | head answers 1st: 1b: 6! | head fails 1st: 15 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 58 | left 1b: 58

59. pin asked for, half a block old; floor none; learnt 1a
   call: 59 | chain asked anew: 30 | a turn ends: 59 | half a block: 78 | head answers 1st: 1a: 25! | head answers 1st: 1b: 26! | head fails 1st: 15 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 59 | left 1b: 59

60. pin asked for, just learnt; floor none; learnt 1b
   call: 60 | chain asked anew: 34 | a turn ends: 60 | half a block: 61 | head answers 1st: 1a: 5! | head answers 1st: 1b: 6! | head fails 1st: 18 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 60 | left 1b: 60

61. pin asked for, half a block old; floor none; learnt 1b
   call: 61 | chain asked anew: 34 | a turn ends: 61 | half a block: 79 | head answers 1st: 1a: 25! | head answers 1st: 1b: 26! | head fails 1st: 18 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 61 | left 1b: 61

62. pin asked for, just learnt; floor none; learnt nothing; 1 head asked for by a pin since replaced
   call: 62 | chain asked anew: 80 | a turn ends: 62 | half a block: 63 | head answers 1st: 1a: 64! | head answers 1st: 1b: 65! | head fails 1st: 7 | pushed 1a: 66! | pushed 1b: 67! | mined 1a: 68! | mined 1b: 69! | left 1a: 62 | left 1b: 62

63. pin asked for, half a block old; floor none; learnt nothing; 1 head asked for by a pin since replaced
   call: 63 | chain asked anew: 80 | a turn ends: 63 | half a block: 81 | head answers 1st: 1a: 75! | head answers 1st: 1b: 71! | head fails 1st: 8 | pushed 1a: 66! | pushed 1b: 67! | mined 1a: 68! | mined 1b: 69! | left 1a: 63 | left 1b: 63

64. pin asked for, just learnt; floor 1a; learnt 1a
   call: 64 | chain asked anew: 54 | a turn ends: 64 | half a block: 75 | head answers 1st: 1a: 5 | head answers 1st: 1b: 6! | head fails 1st: 33 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 64 | mined 1b: 12! | left 1a: 58 | left 1b: 64

65. pin asked for, just learnt; floor 1b; learnt 1b
   call: 65 | chain asked anew: 56 | a turn ends: 65 | half a block: 71 | head answers 1st: 1a: 5! | head answers 1st: 1b: 6 | head fails 1st: 29 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 11! | mined 1b: 65 | left 1a: 65 | left 1b: 60

66. pin at 1a, pushed, this turn, just learnt; floor 1a; learnt 1a; 2 heads asked for by a pin since replaced
   call: 66 | chain asked anew: 66 | a turn ends: 82 | half a block: 83 | head answers 1st: 1a: 27 | head answers 1st: 1b: 56! | head fails 1st: 27 | pushed 1a: 82 | pushed 1b: 67! | mined 1a: 82 | mined 1b: 69! | left 1a: 84 | left 1b: 82

67. pin at 1b, pushed, this turn, just learnt; floor 1b; learnt 1b; 2 heads asked for by a pin since replaced
   call: 67 | chain asked anew: 67 | a turn ends: 85 | half a block: 86 | head answers 1st: 1a: 54! | head answers 1st: 1b: 31 | head fails 1st: 31 | pushed 1a: 66! | pushed 1b: 85 | mined 1a: 68! | mined 1b: 85 | left 1a: 85 | left 1b: 87

68. pin at 1a, this turn, just learnt; floor 1a; learnt 1a; 2 heads asked for by a pin since replaced
   call: 68 | chain asked anew: 68 | a turn ends: 88 | half a block: 89 | head answers 1st: 1a: 35 | head answers 1st: 1b: 56! | head fails 1st: 35 | pushed 1a: 82 | pushed 1b: 67! | mined 1a: 88 | mined 1b: 69! | left 1a: 84 | left 1b: 88

69. pin at 1b, this turn, just learnt; floor 1b; learnt 1b; 2 heads asked for by a pin since replaced
   call: 69 | chain asked anew: 69 | a turn ends: 90 | half a block: 91 | head answers 1st: 1a: 54! | head answers 1st: 1b: 37 | head fails 1st: 37 | pushed 1a: 66! | pushed 1b: 85 | mined 1a: 68! | mined 1b: 90 | left 1a: 90 | left 1b: 87

70. pin asked for, this turn, just learnt; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: 70 | chain asked anew: 70 | a turn ends: 92 | half a block: 93 | head answers 1st: 1a: 64 | head answers 1st: 1b: 65! | head fails 1st: 64 | pushed 1a: 66 | pushed 1b: 67! | mined 1a: 92 | mined 1b: 69! | left 1a: 72 | left 1b: 92

71. pin asked for, half a block old; floor 1b; learnt 1b
   call: 71 | chain asked anew: 56 | a turn ends: 71 | half a block: 94 | head answers 1st: 1a: 25! | head answers 1st: 1b: 26 | head fails 1st: 29 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 11! | mined 1b: 71 | left 1a: 71 | left 1b: 61

72. pin asked for, just learnt; floor none; learnt 1a; 1 head asked for by a pin since replaced
   call: 72 | chain asked anew: 84 | a turn ends: 72 | half a block: 73 | head answers 1st: 1a: 64! | head answers 1st: 1b: 65! | head fails 1st: 58 | pushed 1a: 66! | pushed 1b: 67! | mined 1a: 68! | mined 1b: 69! | left 1a: 72 | left 1b: 72

73. pin asked for, half a block old; floor none; learnt 1a; 1 head asked for by a pin since replaced
   call: 73 | chain asked anew: 84 | a turn ends: 73 | half a block: 95 | head answers 1st: 1a: 75! | head answers 1st: 1b: 71! | head fails 1st: 59 | pushed 1a: 66! | pushed 1b: 67! | mined 1a: 68! | mined 1b: 69! | left 1a: 73 | left 1b: 73

74. pin asked for, this turn, just learnt; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: 74 | chain asked anew: 74 | a turn ends: 96 | half a block: 97 | head answers 1st: 1a: 64! | head answers 1st: 1b: 65 | head fails 1st: 65 | pushed 1a: 66! | pushed 1b: 67 | mined 1a: 68! | mined 1b: 96 | left 1a: 96 | left 1b: 76

75. pin asked for, half a block old; floor 1a; learnt 1a
   call: 75 | chain asked anew: 54 | a turn ends: 75 | half a block: 98 | head answers 1st: 1a: 25 | head answers 1st: 1b: 26! | head fails 1st: 33 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 75 | mined 1b: 12! | left 1a: 59 | left 1b: 75

76. pin asked for, just learnt; floor none; learnt 1b; 1 head asked for by a pin since replaced
   call: 76 | chain asked anew: 87 | a turn ends: 76 | half a block: 77 | head answers 1st: 1a: 64! | head answers 1st: 1b: 65! | head fails 1st: 60 | pushed 1a: 66! | pushed 1b: 67! | mined 1a: 68! | mined 1b: 69! | left 1a: 76 | left 1b: 76

77. pin asked for, half a block old; floor none; learnt 1b; 1 head asked for by a pin since replaced
   call: 77 | chain asked anew: 87 | a turn ends: 77 | half a block: 99 | head answers 1st: 1a: 75! | head answers 1st: 1b: 71! | head fails 1st: 61 | pushed 1a: 66! | pushed 1b: 67! | mined 1a: 68! | mined 1b: 69! | left 1a: 77 | left 1b: 77

78. pin asked for, a block old; floor none; learnt 1a
   call: +50 | chain asked anew: 30 | a turn ends: 78 | half a block: 78 | head answers 1st: 1a: 46! | head answers 1st: 1b: 47! | head fails 1st: 15 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 78 | left 1b: 78

79. pin asked for, a block old; floor none; learnt 1b
   call: +53 | chain asked anew: 34 | a turn ends: 79 | half a block: 79 | head answers 1st: 1a: 46! | head answers 1st: 1b: 47! | head fails 1st: 18 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 79 | left 1b: 79

80. no pin; floor none; learnt nothing; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 80 | a turn ends: 80 | half a block: 80 | head answers 1st: 1a: 54! | head answers 1st: 1b: 56! | head fails 1st: 23 | pushed 1a: 66! | pushed 1b: 67! | mined 1a: 68! | mined 1b: 69! | left 1a: 80 | left 1b: 80

81. pin asked for, a block old; floor none; learnt nothing; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 80 | a turn ends: 81 | half a block: 81 | head answers 1st: 1a: 98! | head answers 1st: 1b: 94! | head fails 1st: 24 | pushed 1a: 66! | pushed 1b: 67! | mined 1a: 68! | mined 1b: 69! | left 1a: 81 | left 1b: 81

82. pin at 1a, pushed, just learnt; floor 1a; learnt 1a; 2 heads asked for by a pin since replaced
   call: 82 | chain asked anew: 82 | a turn ends: 82 | half a block: 83 | head answers 1st: 1a: 27 | head answers 1st: 1b: 56! | head fails 1st: 27 | pushed 1a: 82 | pushed 1b: 67! | mined 1a: 82 | mined 1b: 69! | left 1a: 84 | left 1b: 82

83. pin at 1a, pushed, half a block old; floor 1a; learnt 1a; 2 heads asked for by a pin since replaced
   call: 83 | chain asked anew: 83 | a turn ends: 83 | half a block: 100 | head answers 1st: 1a: 28 | head answers 1st: 1b: 56! | head fails 1st: 28 | pushed 1a: 82 | pushed 1b: 67! | mined 1a: 83 | mined 1b: 69! | left 1a: 84 | left 1b: 83

84. no pin; floor none; learnt 1a; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 84 | a turn ends: 84 | half a block: 84 | head answers 1st: 1a: 54! | head answers 1st: 1b: 56! | head fails 1st: 30 | pushed 1a: 66! | pushed 1b: 67! | mined 1a: 68! | mined 1b: 69! | left 1a: 84 | left 1b: 84

85. pin at 1b, pushed, just learnt; floor 1b; learnt 1b; 2 heads asked for by a pin since replaced
   call: 85 | chain asked anew: 85 | a turn ends: 85 | half a block: 86 | head answers 1st: 1a: 54! | head answers 1st: 1b: 31 | head fails 1st: 31 | pushed 1a: 66! | pushed 1b: 85 | mined 1a: 68! | mined 1b: 85 | left 1a: 85 | left 1b: 87

86. pin at 1b, pushed, half a block old; floor 1b; learnt 1b; 2 heads asked for by a pin since replaced
   call: 86 | chain asked anew: 86 | a turn ends: 86 | half a block: 101 | head answers 1st: 1a: 54! | head answers 1st: 1b: 32 | head fails 1st: 32 | pushed 1a: 66! | pushed 1b: 85 | mined 1a: 68! | mined 1b: 86 | left 1a: 86 | left 1b: 87

87. no pin; floor none; learnt 1b; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 87 | a turn ends: 87 | half a block: 87 | head answers 1st: 1a: 54! | head answers 1st: 1b: 56! | head fails 1st: 34 | pushed 1a: 66! | pushed 1b: 67! | mined 1a: 68! | mined 1b: 69! | left 1a: 87 | left 1b: 87

88. pin at 1a, just learnt; floor 1a; learnt 1a; 2 heads asked for by a pin since replaced
   call: 88 | chain asked anew: 102 | a turn ends: 88 | half a block: 89 | head answers 1st: 1a: 35 | head answers 1st: 1b: 56! | head fails 1st: 35 | pushed 1a: 82 | pushed 1b: 67! | mined 1a: 88 | mined 1b: 69! | left 1a: 84 | left 1b: 88

89. pin at 1a, half a block old; floor 1a; learnt 1a; 2 heads asked for by a pin since replaced
   call: 89 | chain asked anew: 102 | a turn ends: 89 | half a block: 103 | head answers 1st: 1a: 36 | head answers 1st: 1b: 56! | head fails 1st: 36 | pushed 1a: 82 | pushed 1b: 67! | mined 1a: 89 | mined 1b: 69! | left 1a: 84 | left 1b: 89

90. pin at 1b, just learnt; floor 1b; learnt 1b; 2 heads asked for by a pin since replaced
   call: 90 | chain asked anew: 104 | a turn ends: 90 | half a block: 91 | head answers 1st: 1a: 54! | head answers 1st: 1b: 37 | head fails 1st: 37 | pushed 1a: 66! | pushed 1b: 85 | mined 1a: 68! | mined 1b: 90 | left 1a: 90 | left 1b: 87

91. pin at 1b, half a block old; floor 1b; learnt 1b; 2 heads asked for by a pin since replaced
   call: 91 | chain asked anew: 104 | a turn ends: 91 | half a block: 105 | head answers 1st: 1a: 54! | head answers 1st: 1b: 38 | head fails 1st: 38 | pushed 1a: 66! | pushed 1b: 85 | mined 1a: 68! | mined 1b: 91 | left 1a: 91 | left 1b: 87

92. pin asked for, just learnt; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: 92 | chain asked anew: 102 | a turn ends: 92 | half a block: 93 | head answers 1st: 1a: 64 | head answers 1st: 1b: 65! | head fails 1st: 64 | pushed 1a: 66 | pushed 1b: 67! | mined 1a: 92 | mined 1b: 69! | left 1a: 72 | left 1b: 92

93. pin asked for, half a block old; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: 93 | chain asked anew: 102 | a turn ends: 93 | half a block: 106 | head answers 1st: 1a: 75 | head answers 1st: 1b: 71! | head fails 1st: 75 | pushed 1a: 66 | pushed 1b: 67! | mined 1a: 93 | mined 1b: 69! | left 1a: 73 | left 1b: 93

94. pin asked for, a block old; floor 1b; learnt 1b
   call: +74 | chain asked anew: 56 | a turn ends: 94 | half a block: 94 | head answers 1st: 1a: 46! | head answers 1st: 1b: 47 | head fails 1st: 29 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 11! | mined 1b: 94 | left 1a: 94 | left 1b: 79

95. pin asked for, a block old; floor none; learnt 1a; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 84 | a turn ends: 95 | half a block: 95 | head answers 1st: 1a: 98! | head answers 1st: 1b: 94! | head fails 1st: 78 | pushed 1a: 66! | pushed 1b: 67! | mined 1a: 68! | mined 1b: 69! | left 1a: 95 | left 1b: 95

96. pin asked for, just learnt; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: 96 | chain asked anew: 104 | a turn ends: 96 | half a block: 97 | head answers 1st: 1a: 64! | head answers 1st: 1b: 65 | head fails 1st: 65 | pushed 1a: 66! | pushed 1b: 67 | mined 1a: 68! | mined 1b: 96 | left 1a: 96 | left 1b: 76

97. pin asked for, half a block old; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: 97 | chain asked anew: 104 | a turn ends: 97 | half a block: 107 | head answers 1st: 1a: 75! | head answers 1st: 1b: 71 | head fails 1st: 71 | pushed 1a: 66! | pushed 1b: 67 | mined 1a: 68! | mined 1b: 97 | left 1a: 97 | left 1b: 77

98. pin asked for, a block old; floor 1a; learnt 1a
   call: +70 | chain asked anew: 54 | a turn ends: 98 | half a block: 98 | head answers 1st: 1a: 46 | head answers 1st: 1b: 47! | head fails 1st: 33 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 98 | mined 1b: 12! | left 1a: 78 | left 1b: 98

99. pin asked for, a block old; floor none; learnt 1b; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 87 | a turn ends: 99 | half a block: 99 | head answers 1st: 1a: 98! | head answers 1st: 1b: 94! | head fails 1st: 79 | pushed 1a: 66! | pushed 1b: 67! | mined 1a: 68! | mined 1b: 69! | left 1a: 99 | left 1b: 99

100. pin at 1a, pushed, a block old; floor 1a; learnt 1a; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 100 | a turn ends: 100 | half a block: 100 | head answers 1st: 1a: 48 | head answers 1st: 1b: 56! | head fails 1st: 48 | pushed 1a: 82 | pushed 1b: 67! | mined 1a: 100 | mined 1b: 69! | left 1a: 84 | left 1b: 100

101. pin at 1b, pushed, a block old; floor 1b; learnt 1b; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 101 | a turn ends: 101 | half a block: 101 | head answers 1st: 1a: 54! | head answers 1st: 1b: 51 | head fails 1st: 51 | pushed 1a: 66! | pushed 1b: 85 | mined 1a: 68! | mined 1b: 101 | left 1a: 101 | left 1b: 87

102. no pin; floor 1a; learnt 1a; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 102 | a turn ends: 102 | half a block: 102 | head answers 1st: 1a: 54 | head answers 1st: 1b: 56! | head fails 1st: 54 | pushed 1a: 66 | pushed 1b: 67! | mined 1a: 102 | mined 1b: 69! | left 1a: 84 | left 1b: 102

103. pin at 1a, a block old; floor 1a; learnt 1a; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 102 | a turn ends: 103 | half a block: 103 | head answers 1st: 1a: 55 | head answers 1st: 1b: 56! | head fails 1st: 55 | pushed 1a: 82 | pushed 1b: 67! | mined 1a: 103 | mined 1b: 69! | left 1a: 84 | left 1b: 103

104. no pin; floor 1b; learnt 1b; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 104 | a turn ends: 104 | half a block: 104 | head answers 1st: 1a: 54! | head answers 1st: 1b: 56 | head fails 1st: 56 | pushed 1a: 66! | pushed 1b: 67 | mined 1a: 68! | mined 1b: 104 | left 1a: 104 | left 1b: 87

105. pin at 1b, a block old; floor 1b; learnt 1b; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 104 | a turn ends: 105 | half a block: 105 | head answers 1st: 1a: 54! | head answers 1st: 1b: 57 | head fails 1st: 57 | pushed 1a: 66! | pushed 1b: 85 | mined 1a: 68! | mined 1b: 105 | left 1a: 105 | left 1b: 87

106. pin asked for, a block old; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 102 | a turn ends: 106 | half a block: 106 | head answers 1st: 1a: 98 | head answers 1st: 1b: 94! | head fails 1st: 98 | pushed 1a: 66 | pushed 1b: 67! | mined 1a: 106 | mined 1b: 69! | left 1a: 95 | left 1b: 106

107. pin asked for, a block old; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 104 | a turn ends: 107 | half a block: 107 | head answers 1st: 1a: 98! | head answers 1st: 1b: 94 | head fails 1st: 94 | pushed 1a: 66! | pushed 1b: 67 | mined 1a: 68! | mined 1b: 107 | left 1a: 107 | left 1b: 99
```
