# The block position, in a world of one block number

Every standing the position of a chain can be in when the chain has two blocks, `1a` and `1b`, of one number (so one is the other reorganised away), and one head is asked for at a time. Each standing is numbered, with the standing each event leads to: `+` where the event asks for the head, `!` where the newest block learnt (the floor) moves to another, which the block clock beats for once. Printed by `positionTable.test.ts` from `positionModel.ts`; the test walks worlds of two and three numbers the same way, which are too long to print.

```text
1. no pin; floor none; learnt nothing
   call: +2 | chain asked anew: 1 | half a block: 1 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4! | mined 1a: 5! | mined 1b: 6! | left 1a: 1 | left 1b: 1

2. pin asked for, just learnt; floor none; learnt nothing
   call: 2 | chain asked anew: 7 | half a block: 8 | head answers 1st: 1a: 5! | head answers 1st: 1b: 6! | head fails 1st: 1 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 2 | left 1b: 2

3. pin at 1a, pushed, just learnt; floor 1a; learnt 1a
   call: 3 | chain asked anew: 3 | half a block: 13 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3 | pushed 1b: 4! | mined 1a: 3 | mined 1b: 6! | left 1a: 14 | left 1b: 3

4. pin at 1b, pushed, just learnt; floor 1b; learnt 1b
   call: 4 | chain asked anew: 4 | half a block: 15 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4 | mined 1a: 5! | mined 1b: 4 | left 1a: 4 | left 1b: 16

5. pin at 1a, just learnt; floor 1a; learnt 1a
   call: 5 | chain asked anew: 17 | half a block: 18 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3 | pushed 1b: 4! | mined 1a: 5 | mined 1b: 6! | left 1a: 14 | left 1b: 5

6. pin at 1b, just learnt; floor 1b; learnt 1b
   call: 6 | chain asked anew: 19 | half a block: 20 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4 | mined 1a: 5! | mined 1b: 6 | left 1a: 6 | left 1b: 16

7. no pin; floor none; learnt nothing; 1 head asked for by a pin since replaced
   call: +21 | chain asked anew: 7 | half a block: 7 | head answers 1st: 1a: 17! | head answers 1st: 1b: 19! | head fails 1st: 1 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 7 | left 1b: 7

8. pin asked for, half a block old; floor none; learnt nothing
   call: 8 | chain asked anew: 7 | half a block: 22 | head answers 1st: 1a: 18! | head answers 1st: 1b: 20! | head fails 1st: 1 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 8 | left 1b: 8

9. pin at 1a, pushed, just learnt; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: 9 | chain asked anew: 9 | half a block: 23 | head answers 1st: 1a: 3 | head answers 1st: 1b: 19! | head fails 1st: 3 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 9 | mined 1b: 12! | left 1a: 24 | left 1b: 9

10. pin at 1b, pushed, just learnt; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: 10 | chain asked anew: 10 | half a block: 25 | head answers 1st: 1a: 17! | head answers 1st: 1b: 4 | head fails 1st: 4 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 11! | mined 1b: 10 | left 1a: 10 | left 1b: 26

11. pin at 1a, just learnt; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: 11 | chain asked anew: 27 | half a block: 28 | head answers 1st: 1a: 5 | head answers 1st: 1b: 19! | head fails 1st: 5 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 11 | mined 1b: 12! | left 1a: 24 | left 1b: 11

12. pin at 1b, just learnt; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: 12 | chain asked anew: 29 | half a block: 30 | head answers 1st: 1a: 17! | head answers 1st: 1b: 6 | head fails 1st: 6 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 11! | mined 1b: 12 | left 1a: 12 | left 1b: 26

13. pin at 1a, pushed, half a block old; floor 1a; learnt 1a
   call: 13 | chain asked anew: 13 | half a block: 31 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3 | pushed 1b: 4! | mined 1a: 13 | mined 1b: 6! | left 1a: 14 | left 1b: 13

14. no pin; floor none; learnt 1a
   call: +32 | chain asked anew: 14 | half a block: 14 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4! | mined 1a: 5! | mined 1b: 6! | left 1a: 14 | left 1b: 14

15. pin at 1b, pushed, half a block old; floor 1b; learnt 1b
   call: 15 | chain asked anew: 15 | half a block: 33 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4 | mined 1a: 5! | mined 1b: 15 | left 1a: 15 | left 1b: 16

16. no pin; floor none; learnt 1b
   call: +34 | chain asked anew: 16 | half a block: 16 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4! | mined 1a: 5! | mined 1b: 6! | left 1a: 16 | left 1b: 16

17. no pin; floor 1a; learnt 1a
   call: +35 | chain asked anew: 17 | half a block: 17 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3 | pushed 1b: 4! | mined 1a: 17 | mined 1b: 6! | left 1a: 14 | left 1b: 17

18. pin at 1a, half a block old; floor 1a; learnt 1a
   call: 18 | chain asked anew: 17 | half a block: 36 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3 | pushed 1b: 4! | mined 1a: 18 | mined 1b: 6! | left 1a: 14 | left 1b: 18

19. no pin; floor 1b; learnt 1b
   call: +37 | chain asked anew: 19 | half a block: 19 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4 | mined 1a: 5! | mined 1b: 19 | left 1a: 19 | left 1b: 16

20. pin at 1b, half a block old; floor 1b; learnt 1b
   call: 20 | chain asked anew: 19 | half a block: 38 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4 | mined 1a: 5! | mined 1b: 20 | left 1a: 20 | left 1b: 16

21. pin asked for, just learnt; floor none; learnt nothing; 1 head asked for by a pin since replaced
   call: 21 | chain asked anew: 39 | half a block: 40 | head answers 1st: 1a: 35! | head answers 1st: 1b: 37! | head fails 1st: 2 | pushed 1a: 41! | pushed 1b: 42! | mined 1a: 43! | mined 1b: 44! | left 1a: 21 | left 1b: 21

22. pin asked for, a block old; floor none; learnt nothing
   call: +21 | chain asked anew: 7 | half a block: 22 | head answers 1st: 1a: 36! | head answers 1st: 1b: 38! | head fails 1st: 1 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 22 | left 1b: 22

23. pin at 1a, pushed, half a block old; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: 23 | chain asked anew: 23 | half a block: 45 | head answers 1st: 1a: 13 | head answers 1st: 1b: 19! | head fails 1st: 13 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 23 | mined 1b: 12! | left 1a: 24 | left 1b: 23

24. no pin; floor none; learnt 1a; 1 head asked for by a pin since replaced
   call: +46 | chain asked anew: 24 | half a block: 24 | head answers 1st: 1a: 17! | head answers 1st: 1b: 19! | head fails 1st: 14 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 24 | left 1b: 24

25. pin at 1b, pushed, half a block old; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: 25 | chain asked anew: 25 | half a block: 47 | head answers 1st: 1a: 17! | head answers 1st: 1b: 15 | head fails 1st: 15 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 11! | mined 1b: 25 | left 1a: 25 | left 1b: 26

26. no pin; floor none; learnt 1b; 1 head asked for by a pin since replaced
   call: +48 | chain asked anew: 26 | half a block: 26 | head answers 1st: 1a: 17! | head answers 1st: 1b: 19! | head fails 1st: 16 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 26 | left 1b: 26

27. no pin; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: +49 | chain asked anew: 27 | half a block: 27 | head answers 1st: 1a: 17 | head answers 1st: 1b: 19! | head fails 1st: 17 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 27 | mined 1b: 12! | left 1a: 24 | left 1b: 27

28. pin at 1a, half a block old; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: 28 | chain asked anew: 27 | half a block: 50 | head answers 1st: 1a: 18 | head answers 1st: 1b: 19! | head fails 1st: 18 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 28 | mined 1b: 12! | left 1a: 24 | left 1b: 28

29. no pin; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: +51 | chain asked anew: 29 | half a block: 29 | head answers 1st: 1a: 17! | head answers 1st: 1b: 19 | head fails 1st: 19 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 11! | mined 1b: 29 | left 1a: 29 | left 1b: 26

30. pin at 1b, half a block old; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: 30 | chain asked anew: 29 | half a block: 52 | head answers 1st: 1a: 17! | head answers 1st: 1b: 20 | head fails 1st: 20 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 11! | mined 1b: 30 | left 1a: 30 | left 1b: 26

31. pin at 1a, pushed, a block old; floor 1a; learnt 1a
   call: +35 | chain asked anew: 31 | half a block: 31 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3 | pushed 1b: 4! | mined 1a: 31 | mined 1b: 6! | left 1a: 14 | left 1b: 31

32. pin asked for, just learnt; floor none; learnt 1a
   call: 32 | chain asked anew: 24 | half a block: 53 | head answers 1st: 1a: 5! | head answers 1st: 1b: 6! | head fails 1st: 14 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 32 | left 1b: 32

33. pin at 1b, pushed, a block old; floor 1b; learnt 1b
   call: +37 | chain asked anew: 33 | half a block: 33 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4 | mined 1a: 5! | mined 1b: 33 | left 1a: 33 | left 1b: 16

34. pin asked for, just learnt; floor none; learnt 1b
   call: 34 | chain asked anew: 26 | half a block: 54 | head answers 1st: 1a: 5! | head answers 1st: 1b: 6! | head fails 1st: 16 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 34 | left 1b: 34

35. pin asked for, just learnt; floor 1a; learnt 1a
   call: 35 | chain asked anew: 27 | half a block: 55 | head answers 1st: 1a: 5 | head answers 1st: 1b: 6! | head fails 1st: 17 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 35 | mined 1b: 12! | left 1a: 32 | left 1b: 35

36. pin at 1a, a block old; floor 1a; learnt 1a
   call: +35 | chain asked anew: 17 | half a block: 36 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3 | pushed 1b: 4! | mined 1a: 36 | mined 1b: 6! | left 1a: 14 | left 1b: 36

37. pin asked for, just learnt; floor 1b; learnt 1b
   call: 37 | chain asked anew: 29 | half a block: 56 | head answers 1st: 1a: 5! | head answers 1st: 1b: 6 | head fails 1st: 19 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 11! | mined 1b: 37 | left 1a: 37 | left 1b: 34

38. pin at 1b, a block old; floor 1b; learnt 1b
   call: +37 | chain asked anew: 19 | half a block: 38 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4 | mined 1a: 5! | mined 1b: 38 | left 1a: 38 | left 1b: 16

39. no pin; floor none; learnt nothing; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 39 | half a block: 39 | head answers 1st: 1a: 27! | head answers 1st: 1b: 29! | head fails 1st: 7 | pushed 1a: 41! | pushed 1b: 42! | mined 1a: 43! | mined 1b: 44! | left 1a: 39 | left 1b: 39

40. pin asked for, half a block old; floor none; learnt nothing; 1 head asked for by a pin since replaced
   call: 40 | chain asked anew: 39 | half a block: 57 | head answers 1st: 1a: 55! | head answers 1st: 1b: 56! | head fails 1st: 8 | pushed 1a: 41! | pushed 1b: 42! | mined 1a: 43! | mined 1b: 44! | left 1a: 40 | left 1b: 40

41. pin at 1a, pushed, just learnt; floor 1a; learnt 1a; 2 heads asked for by a pin since replaced
   call: 41 | chain asked anew: 41 | half a block: 58 | head answers 1st: 1a: 9 | head answers 1st: 1b: 29! | head fails 1st: 9 | pushed 1a: 41 | pushed 1b: 42! | mined 1a: 41 | mined 1b: 44! | left 1a: 59 | left 1b: 41

42. pin at 1b, pushed, just learnt; floor 1b; learnt 1b; 2 heads asked for by a pin since replaced
   call: 42 | chain asked anew: 42 | half a block: 60 | head answers 1st: 1a: 27! | head answers 1st: 1b: 10 | head fails 1st: 10 | pushed 1a: 41! | pushed 1b: 42 | mined 1a: 43! | mined 1b: 42 | left 1a: 42 | left 1b: 61

43. pin at 1a, just learnt; floor 1a; learnt 1a; 2 heads asked for by a pin since replaced
   call: 43 | chain asked anew: 62 | half a block: 63 | head answers 1st: 1a: 11 | head answers 1st: 1b: 29! | head fails 1st: 11 | pushed 1a: 41 | pushed 1b: 42! | mined 1a: 43 | mined 1b: 44! | left 1a: 59 | left 1b: 43

44. pin at 1b, just learnt; floor 1b; learnt 1b; 2 heads asked for by a pin since replaced
   call: 44 | chain asked anew: 64 | half a block: 65 | head answers 1st: 1a: 27! | head answers 1st: 1b: 12 | head fails 1st: 12 | pushed 1a: 41! | pushed 1b: 42 | mined 1a: 43! | mined 1b: 44 | left 1a: 44 | left 1b: 61

45. pin at 1a, pushed, a block old; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: +49 | chain asked anew: 45 | half a block: 45 | head answers 1st: 1a: 31 | head answers 1st: 1b: 19! | head fails 1st: 31 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 45 | mined 1b: 12! | left 1a: 24 | left 1b: 45

46. pin asked for, just learnt; floor none; learnt 1a; 1 head asked for by a pin since replaced
   call: 46 | chain asked anew: 59 | half a block: 66 | head answers 1st: 1a: 35! | head answers 1st: 1b: 37! | head fails 1st: 32 | pushed 1a: 41! | pushed 1b: 42! | mined 1a: 43! | mined 1b: 44! | left 1a: 46 | left 1b: 46

47. pin at 1b, pushed, a block old; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: +51 | chain asked anew: 47 | half a block: 47 | head answers 1st: 1a: 17! | head answers 1st: 1b: 33 | head fails 1st: 33 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 11! | mined 1b: 47 | left 1a: 47 | left 1b: 26

48. pin asked for, just learnt; floor none; learnt 1b; 1 head asked for by a pin since replaced
   call: 48 | chain asked anew: 61 | half a block: 67 | head answers 1st: 1a: 35! | head answers 1st: 1b: 37! | head fails 1st: 34 | pushed 1a: 41! | pushed 1b: 42! | mined 1a: 43! | mined 1b: 44! | left 1a: 48 | left 1b: 48

49. pin asked for, just learnt; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: 49 | chain asked anew: 62 | half a block: 68 | head answers 1st: 1a: 35 | head answers 1st: 1b: 37! | head fails 1st: 35 | pushed 1a: 41 | pushed 1b: 42! | mined 1a: 49 | mined 1b: 44! | left 1a: 46 | left 1b: 49

50. pin at 1a, a block old; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: +49 | chain asked anew: 27 | half a block: 50 | head answers 1st: 1a: 36 | head answers 1st: 1b: 19! | head fails 1st: 36 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 50 | mined 1b: 12! | left 1a: 24 | left 1b: 50

51. pin asked for, just learnt; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: 51 | chain asked anew: 64 | half a block: 69 | head answers 1st: 1a: 35! | head answers 1st: 1b: 37 | head fails 1st: 37 | pushed 1a: 41! | pushed 1b: 42 | mined 1a: 43! | mined 1b: 51 | left 1a: 51 | left 1b: 48

52. pin at 1b, a block old; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: +51 | chain asked anew: 29 | half a block: 52 | head answers 1st: 1a: 17! | head answers 1st: 1b: 38 | head fails 1st: 38 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 11! | mined 1b: 52 | left 1a: 52 | left 1b: 26

53. pin asked for, half a block old; floor none; learnt 1a
   call: 53 | chain asked anew: 24 | half a block: 70 | head answers 1st: 1a: 18! | head answers 1st: 1b: 20! | head fails 1st: 14 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 53 | left 1b: 53

54. pin asked for, half a block old; floor none; learnt 1b
   call: 54 | chain asked anew: 26 | half a block: 71 | head answers 1st: 1a: 18! | head answers 1st: 1b: 20! | head fails 1st: 16 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 54 | left 1b: 54

55. pin asked for, half a block old; floor 1a; learnt 1a
   call: 55 | chain asked anew: 27 | half a block: 72 | head answers 1st: 1a: 18 | head answers 1st: 1b: 20! | head fails 1st: 17 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 55 | mined 1b: 12! | left 1a: 53 | left 1b: 55

56. pin asked for, half a block old; floor 1b; learnt 1b
   call: 56 | chain asked anew: 29 | half a block: 73 | head answers 1st: 1a: 18! | head answers 1st: 1b: 20 | head fails 1st: 19 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 11! | mined 1b: 56 | left 1a: 56 | left 1b: 54

57. pin asked for, a block old; floor none; learnt nothing; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 39 | half a block: 57 | head answers 1st: 1a: 72! | head answers 1st: 1b: 73! | head fails 1st: 22 | pushed 1a: 41! | pushed 1b: 42! | mined 1a: 43! | mined 1b: 44! | left 1a: 57 | left 1b: 57

58. pin at 1a, pushed, half a block old; floor 1a; learnt 1a; 2 heads asked for by a pin since replaced
   call: 58 | chain asked anew: 58 | half a block: 74 | head answers 1st: 1a: 23 | head answers 1st: 1b: 29! | head fails 1st: 23 | pushed 1a: 41 | pushed 1b: 42! | mined 1a: 58 | mined 1b: 44! | left 1a: 59 | left 1b: 58

59. no pin; floor none; learnt 1a; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 59 | half a block: 59 | head answers 1st: 1a: 27! | head answers 1st: 1b: 29! | head fails 1st: 24 | pushed 1a: 41! | pushed 1b: 42! | mined 1a: 43! | mined 1b: 44! | left 1a: 59 | left 1b: 59

60. pin at 1b, pushed, half a block old; floor 1b; learnt 1b; 2 heads asked for by a pin since replaced
   call: 60 | chain asked anew: 60 | half a block: 75 | head answers 1st: 1a: 27! | head answers 1st: 1b: 25 | head fails 1st: 25 | pushed 1a: 41! | pushed 1b: 42 | mined 1a: 43! | mined 1b: 60 | left 1a: 60 | left 1b: 61

61. no pin; floor none; learnt 1b; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 61 | half a block: 61 | head answers 1st: 1a: 27! | head answers 1st: 1b: 29! | head fails 1st: 26 | pushed 1a: 41! | pushed 1b: 42! | mined 1a: 43! | mined 1b: 44! | left 1a: 61 | left 1b: 61

62. no pin; floor 1a; learnt 1a; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 62 | half a block: 62 | head answers 1st: 1a: 27 | head answers 1st: 1b: 29! | head fails 1st: 27 | pushed 1a: 41 | pushed 1b: 42! | mined 1a: 62 | mined 1b: 44! | left 1a: 59 | left 1b: 62

63. pin at 1a, half a block old; floor 1a; learnt 1a; 2 heads asked for by a pin since replaced
   call: 63 | chain asked anew: 62 | half a block: 76 | head answers 1st: 1a: 28 | head answers 1st: 1b: 29! | head fails 1st: 28 | pushed 1a: 41 | pushed 1b: 42! | mined 1a: 63 | mined 1b: 44! | left 1a: 59 | left 1b: 63

64. no pin; floor 1b; learnt 1b; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 64 | half a block: 64 | head answers 1st: 1a: 27! | head answers 1st: 1b: 29 | head fails 1st: 29 | pushed 1a: 41! | pushed 1b: 42 | mined 1a: 43! | mined 1b: 64 | left 1a: 64 | left 1b: 61

65. pin at 1b, half a block old; floor 1b; learnt 1b; 2 heads asked for by a pin since replaced
   call: 65 | chain asked anew: 64 | half a block: 77 | head answers 1st: 1a: 27! | head answers 1st: 1b: 30 | head fails 1st: 30 | pushed 1a: 41! | pushed 1b: 42 | mined 1a: 43! | mined 1b: 65 | left 1a: 65 | left 1b: 61

66. pin asked for, half a block old; floor none; learnt 1a; 1 head asked for by a pin since replaced
   call: 66 | chain asked anew: 59 | half a block: 78 | head answers 1st: 1a: 55! | head answers 1st: 1b: 56! | head fails 1st: 53 | pushed 1a: 41! | pushed 1b: 42! | mined 1a: 43! | mined 1b: 44! | left 1a: 66 | left 1b: 66

67. pin asked for, half a block old; floor none; learnt 1b; 1 head asked for by a pin since replaced
   call: 67 | chain asked anew: 61 | half a block: 79 | head answers 1st: 1a: 55! | head answers 1st: 1b: 56! | head fails 1st: 54 | pushed 1a: 41! | pushed 1b: 42! | mined 1a: 43! | mined 1b: 44! | left 1a: 67 | left 1b: 67

68. pin asked for, half a block old; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: 68 | chain asked anew: 62 | half a block: 80 | head answers 1st: 1a: 55 | head answers 1st: 1b: 56! | head fails 1st: 55 | pushed 1a: 41 | pushed 1b: 42! | mined 1a: 68 | mined 1b: 44! | left 1a: 66 | left 1b: 68

69. pin asked for, half a block old; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: 69 | chain asked anew: 64 | half a block: 81 | head answers 1st: 1a: 55! | head answers 1st: 1b: 56 | head fails 1st: 56 | pushed 1a: 41! | pushed 1b: 42 | mined 1a: 43! | mined 1b: 69 | left 1a: 69 | left 1b: 67

70. pin asked for, a block old; floor none; learnt 1a
   call: +46 | chain asked anew: 24 | half a block: 70 | head answers 1st: 1a: 36! | head answers 1st: 1b: 38! | head fails 1st: 14 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 70 | left 1b: 70

71. pin asked for, a block old; floor none; learnt 1b
   call: +48 | chain asked anew: 26 | half a block: 71 | head answers 1st: 1a: 36! | head answers 1st: 1b: 38! | head fails 1st: 16 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11! | mined 1b: 12! | left 1a: 71 | left 1b: 71

72. pin asked for, a block old; floor 1a; learnt 1a
   call: +49 | chain asked anew: 27 | half a block: 72 | head answers 1st: 1a: 36 | head answers 1st: 1b: 38! | head fails 1st: 17 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 72 | mined 1b: 12! | left 1a: 70 | left 1b: 72

73. pin asked for, a block old; floor 1b; learnt 1b
   call: +51 | chain asked anew: 29 | half a block: 73 | head answers 1st: 1a: 36! | head answers 1st: 1b: 38 | head fails 1st: 19 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 11! | mined 1b: 73 | left 1a: 73 | left 1b: 71

74. pin at 1a, pushed, a block old; floor 1a; learnt 1a; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 74 | half a block: 74 | head answers 1st: 1a: 45 | head answers 1st: 1b: 29! | head fails 1st: 45 | pushed 1a: 41 | pushed 1b: 42! | mined 1a: 74 | mined 1b: 44! | left 1a: 59 | left 1b: 74

75. pin at 1b, pushed, a block old; floor 1b; learnt 1b; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 75 | half a block: 75 | head answers 1st: 1a: 27! | head answers 1st: 1b: 47 | head fails 1st: 47 | pushed 1a: 41! | pushed 1b: 42 | mined 1a: 43! | mined 1b: 75 | left 1a: 75 | left 1b: 61

76. pin at 1a, a block old; floor 1a; learnt 1a; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 62 | half a block: 76 | head answers 1st: 1a: 50 | head answers 1st: 1b: 29! | head fails 1st: 50 | pushed 1a: 41 | pushed 1b: 42! | mined 1a: 76 | mined 1b: 44! | left 1a: 59 | left 1b: 76

77. pin at 1b, a block old; floor 1b; learnt 1b; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 64 | half a block: 77 | head answers 1st: 1a: 27! | head answers 1st: 1b: 52 | head fails 1st: 52 | pushed 1a: 41! | pushed 1b: 42 | mined 1a: 43! | mined 1b: 77 | left 1a: 77 | left 1b: 61

78. pin asked for, a block old; floor none; learnt 1a; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 59 | half a block: 78 | head answers 1st: 1a: 72! | head answers 1st: 1b: 73! | head fails 1st: 70 | pushed 1a: 41! | pushed 1b: 42! | mined 1a: 43! | mined 1b: 44! | left 1a: 78 | left 1b: 78

79. pin asked for, a block old; floor none; learnt 1b; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 61 | half a block: 79 | head answers 1st: 1a: 72! | head answers 1st: 1b: 73! | head fails 1st: 71 | pushed 1a: 41! | pushed 1b: 42! | mined 1a: 43! | mined 1b: 44! | left 1a: 79 | left 1b: 79

80. pin asked for, a block old; floor 1a; learnt 1a; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 62 | half a block: 80 | head answers 1st: 1a: 72 | head answers 1st: 1b: 73! | head fails 1st: 72 | pushed 1a: 41 | pushed 1b: 42! | mined 1a: 80 | mined 1b: 44! | left 1a: 78 | left 1b: 80

81. pin asked for, a block old; floor 1b; learnt 1b; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 64 | half a block: 81 | head answers 1st: 1a: 72! | head answers 1st: 1b: 73 | head fails 1st: 73 | pushed 1a: 41! | pushed 1b: 42 | mined 1a: 43! | mined 1b: 81 | left 1a: 81 | left 1b: 79
```
