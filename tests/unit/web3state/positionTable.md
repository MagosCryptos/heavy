# The block position, in a world of one block number

Every standing the position of a chain can be in when the chain has two blocks, `1a` and `1b`, of one number (so one is the other reorganised away), and one head is asked for at a time. Each standing is numbered, with the standing each event leads to: `+` where the event asks for the head, `!` where a pushed head is new (the beat). Printed by `positionTable.test.ts` from `positionModel.ts`; the test walks worlds of two and three numbers the same way, which are too long to print.

```text
1. no pin; floor none; learnt nothing; latest pushed none
   call: +2 | chain asked anew: 1 | half a block: 1 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4! | mined 1a: 5 | mined 1b: 6 | left 1a: 1 | left 1b: 1

2. pin asked for, just learnt; floor none; learnt nothing; latest pushed none
   call: 2 | chain asked anew: 7 | half a block: 8 | head answers 1st: 1a: 5 | head answers 1st: 1b: 6 | head fails 1st: 1 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 12 | left 1a: 2 | left 1b: 2

3. pin at 1a, pushed, just learnt; floor 1a; learnt 1a; latest pushed 1a
   call: 3 | chain asked anew: 3 | half a block: 13 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3 | pushed 1b: 4! | mined 1a: 3 | mined 1b: 14 | left 1a: 15 | left 1b: 3

4. pin at 1b, pushed, just learnt; floor 1b; learnt 1b; latest pushed 1b
   call: 4 | chain asked anew: 4 | half a block: 16 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4 | mined 1a: 17 | mined 1b: 4 | left 1a: 4 | left 1b: 18

5. pin at 1a, just learnt; floor 1a; learnt 1a; latest pushed none
   call: 5 | chain asked anew: 19 | half a block: 20 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4! | mined 1a: 5 | mined 1b: 6 | left 1a: 21 | left 1b: 5

6. pin at 1b, just learnt; floor 1b; learnt 1b; latest pushed none
   call: 6 | chain asked anew: 22 | half a block: 23 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4! | mined 1a: 5 | mined 1b: 6 | left 1a: 6 | left 1b: 24

7. no pin; floor none; learnt nothing; latest pushed none; 1 head asked for by a pin since replaced
   call: +25 | chain asked anew: 7 | half a block: 7 | head answers 1st: 1a: 19 | head answers 1st: 1b: 22 | head fails 1st: 1 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 12 | left 1a: 7 | left 1b: 7

8. pin asked for, half a block old; floor none; learnt nothing; latest pushed none
   call: 8 | chain asked anew: 7 | half a block: 26 | head answers 1st: 1a: 20 | head answers 1st: 1b: 23 | head fails 1st: 1 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 12 | left 1a: 8 | left 1b: 8

9. pin at 1a, pushed, just learnt; floor 1a; learnt 1a; latest pushed 1a; 1 head asked for by a pin since replaced
   call: 9 | chain asked anew: 9 | half a block: 27 | head answers 1st: 1a: 3 | head answers 1st: 1b: 28 | head fails 1st: 3 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 9 | mined 1b: 29 | left 1a: 30 | left 1b: 9

10. pin at 1b, pushed, just learnt; floor 1b; learnt 1b; latest pushed 1b; 1 head asked for by a pin since replaced
   call: 10 | chain asked anew: 10 | half a block: 31 | head answers 1st: 1a: 32 | head answers 1st: 1b: 4 | head fails 1st: 4 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 33 | mined 1b: 10 | left 1a: 10 | left 1b: 34

11. pin at 1a, just learnt; floor 1a; learnt 1a; latest pushed none; 1 head asked for by a pin since replaced
   call: 11 | chain asked anew: 35 | half a block: 36 | head answers 1st: 1a: 5 | head answers 1st: 1b: 22 | head fails 1st: 5 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 12 | left 1a: 37 | left 1b: 11

12. pin at 1b, just learnt; floor 1b; learnt 1b; latest pushed none; 1 head asked for by a pin since replaced
   call: 12 | chain asked anew: 38 | half a block: 39 | head answers 1st: 1a: 19 | head answers 1st: 1b: 6 | head fails 1st: 6 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 12 | left 1a: 12 | left 1b: 40

13. pin at 1a, pushed, half a block old; floor 1a; learnt 1a; latest pushed 1a
   call: 13 | chain asked anew: 13 | half a block: 41 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3 | pushed 1b: 4! | mined 1a: 13 | mined 1b: 14 | left 1a: 15 | left 1b: 13

14. pin at 1b, just learnt; floor 1b; learnt 1b; latest pushed 1a
   call: 14 | chain asked anew: 28 | half a block: 42 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 43 | mined 1a: 44 | mined 1b: 14 | left 1a: 14 | left 1b: 45

15. no pin; floor none; learnt 1a; latest pushed 1a
   call: +46 | chain asked anew: 15 | half a block: 15 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3 | pushed 1b: 43 | mined 1a: 44 | mined 1b: 14 | left 1a: 15 | left 1b: 15

16. pin at 1b, pushed, half a block old; floor 1b; learnt 1b; latest pushed 1b
   call: 16 | chain asked anew: 16 | half a block: 47 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4 | mined 1a: 17 | mined 1b: 16 | left 1a: 16 | left 1b: 18

17. pin at 1a, just learnt; floor 1a; learnt 1a; latest pushed 1b
   call: 17 | chain asked anew: 32 | half a block: 48 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 49 | pushed 1b: 4! | mined 1a: 17 | mined 1b: 50 | left 1a: 51 | left 1b: 17

18. no pin; floor none; learnt 1b; latest pushed 1b
   call: +52 | chain asked anew: 18 | half a block: 18 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 49 | pushed 1b: 4 | mined 1a: 17 | mined 1b: 50 | left 1a: 18 | left 1b: 18

19. no pin; floor 1a; learnt 1a; latest pushed none
   call: +53 | chain asked anew: 19 | half a block: 19 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4! | mined 1a: 19 | mined 1b: 6 | left 1a: 21 | left 1b: 19

20. pin at 1a, half a block old; floor 1a; learnt 1a; latest pushed none
   call: 20 | chain asked anew: 19 | half a block: 54 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4! | mined 1a: 20 | mined 1b: 6 | left 1a: 21 | left 1b: 20

21. no pin; floor none; learnt 1a; latest pushed none
   call: +55 | chain asked anew: 21 | half a block: 21 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4! | mined 1a: 5 | mined 1b: 6 | left 1a: 21 | left 1b: 21

22. no pin; floor 1b; learnt 1b; latest pushed none
   call: +56 | chain asked anew: 22 | half a block: 22 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4! | mined 1a: 5 | mined 1b: 22 | left 1a: 22 | left 1b: 24

23. pin at 1b, half a block old; floor 1b; learnt 1b; latest pushed none
   call: 23 | chain asked anew: 22 | half a block: 57 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4! | mined 1a: 5 | mined 1b: 23 | left 1a: 23 | left 1b: 24

24. no pin; floor none; learnt 1b; latest pushed none
   call: +58 | chain asked anew: 24 | half a block: 24 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4! | mined 1a: 5 | mined 1b: 6 | left 1a: 24 | left 1b: 24

25. pin asked for, just learnt; floor none; learnt nothing; latest pushed none; 1 head asked for by a pin since replaced
   call: 25 | chain asked anew: 59 | half a block: 60 | head answers 1st: 1a: 53 | head answers 1st: 1b: 56 | head fails 1st: 2 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 64 | left 1a: 25 | left 1b: 25

26. pin asked for, a block old; floor none; learnt nothing; latest pushed none
   call: +25 | chain asked anew: 7 | half a block: 26 | head answers 1st: 1a: 54 | head answers 1st: 1b: 57 | head fails 1st: 1 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 12 | left 1a: 26 | left 1b: 26

27. pin at 1a, pushed, half a block old; floor 1a; learnt 1a; latest pushed 1a; 1 head asked for by a pin since replaced
   call: 27 | chain asked anew: 27 | half a block: 65 | head answers 1st: 1a: 13 | head answers 1st: 1b: 28 | head fails 1st: 13 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 27 | mined 1b: 29 | left 1a: 30 | left 1b: 27

28. no pin; floor 1b; learnt 1b; latest pushed 1a
   call: +66 | chain asked anew: 28 | half a block: 28 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 43 | mined 1a: 44 | mined 1b: 28 | left 1a: 28 | left 1b: 45

29. pin at 1b, just learnt; floor 1b; learnt 1b; latest pushed 1a; 1 head asked for by a pin since replaced
   call: 29 | chain asked anew: 67 | half a block: 68 | head answers 1st: 1a: 69 | head answers 1st: 1b: 14 | head fails 1st: 14 | pushed 1a: 9! | pushed 1b: 70 | mined 1a: 71 | mined 1b: 29 | left 1a: 29 | left 1b: 72

30. no pin; floor none; learnt 1a; latest pushed 1a; 1 head asked for by a pin since replaced
   call: +73 | chain asked anew: 30 | half a block: 30 | head answers 1st: 1a: 69 | head answers 1st: 1b: 28 | head fails 1st: 15 | pushed 1a: 9 | pushed 1b: 70 | mined 1a: 71 | mined 1b: 29 | left 1a: 30 | left 1b: 30

31. pin at 1b, pushed, half a block old; floor 1b; learnt 1b; latest pushed 1b; 1 head asked for by a pin since replaced
   call: 31 | chain asked anew: 31 | half a block: 74 | head answers 1st: 1a: 32 | head answers 1st: 1b: 16 | head fails 1st: 16 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 33 | mined 1b: 31 | left 1a: 31 | left 1b: 34

32. no pin; floor 1a; learnt 1a; latest pushed 1b
   call: +75 | chain asked anew: 32 | half a block: 32 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 49 | pushed 1b: 4! | mined 1a: 32 | mined 1b: 50 | left 1a: 51 | left 1b: 32

33. pin at 1a, just learnt; floor 1a; learnt 1a; latest pushed 1b; 1 head asked for by a pin since replaced
   call: 33 | chain asked anew: 76 | half a block: 77 | head answers 1st: 1a: 17 | head answers 1st: 1b: 78 | head fails 1st: 17 | pushed 1a: 79 | pushed 1b: 10! | mined 1a: 33 | mined 1b: 80 | left 1a: 81 | left 1b: 33

34. no pin; floor none; learnt 1b; latest pushed 1b; 1 head asked for by a pin since replaced
   call: +82 | chain asked anew: 34 | half a block: 34 | head answers 1st: 1a: 32 | head answers 1st: 1b: 78 | head fails 1st: 18 | pushed 1a: 79 | pushed 1b: 10 | mined 1a: 33 | mined 1b: 80 | left 1a: 34 | left 1b: 34

35. no pin; floor 1a; learnt 1a; latest pushed none; 1 head asked for by a pin since replaced
   call: +83 | chain asked anew: 35 | half a block: 35 | head answers 1st: 1a: 19 | head answers 1st: 1b: 22 | head fails 1st: 19 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 35 | mined 1b: 12 | left 1a: 37 | left 1b: 35

36. pin at 1a, half a block old; floor 1a; learnt 1a; latest pushed none; 1 head asked for by a pin since replaced
   call: 36 | chain asked anew: 35 | half a block: 84 | head answers 1st: 1a: 20 | head answers 1st: 1b: 22 | head fails 1st: 20 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 36 | mined 1b: 12 | left 1a: 37 | left 1b: 36

37. no pin; floor none; learnt 1a; latest pushed none; 1 head asked for by a pin since replaced
   call: +85 | chain asked anew: 37 | half a block: 37 | head answers 1st: 1a: 19 | head answers 1st: 1b: 22 | head fails 1st: 21 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 12 | left 1a: 37 | left 1b: 37

38. no pin; floor 1b; learnt 1b; latest pushed none; 1 head asked for by a pin since replaced
   call: +86 | chain asked anew: 38 | half a block: 38 | head answers 1st: 1a: 19 | head answers 1st: 1b: 22 | head fails 1st: 22 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 38 | left 1a: 38 | left 1b: 40

39. pin at 1b, half a block old; floor 1b; learnt 1b; latest pushed none; 1 head asked for by a pin since replaced
   call: 39 | chain asked anew: 38 | half a block: 87 | head answers 1st: 1a: 19 | head answers 1st: 1b: 23 | head fails 1st: 23 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 39 | left 1a: 39 | left 1b: 40

40. no pin; floor none; learnt 1b; latest pushed none; 1 head asked for by a pin since replaced
   call: +88 | chain asked anew: 40 | half a block: 40 | head answers 1st: 1a: 19 | head answers 1st: 1b: 22 | head fails 1st: 24 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 12 | left 1a: 40 | left 1b: 40

41. pin at 1a, pushed, a block old; floor 1a; learnt 1a; latest pushed 1a
   call: +89 | chain asked anew: 41 | half a block: 41 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3 | pushed 1b: 4! | mined 1a: 41 | mined 1b: 14 | left 1a: 15 | left 1b: 41

42. pin at 1b, half a block old; floor 1b; learnt 1b; latest pushed 1a
   call: 42 | chain asked anew: 28 | half a block: 90 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 43 | mined 1a: 44 | mined 1b: 42 | left 1a: 42 | left 1b: 45

43. pin at 1b, pushed, just learnt; floor 1b; learnt 1b; latest pushed 1a
   call: 43 | chain asked anew: 43 | half a block: 91 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 43 | mined 1a: 44 | mined 1b: 43 | left 1a: 43 | left 1b: 45

44. pin at 1a, just learnt; floor 1a; learnt 1a; latest pushed 1a
   call: 44 | chain asked anew: 69 | half a block: 92 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3 | pushed 1b: 4! | mined 1a: 44 | mined 1b: 14 | left 1a: 15 | left 1b: 44

45. no pin; floor none; learnt 1b; latest pushed 1a
   call: +93 | chain asked anew: 45 | half a block: 45 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3 | pushed 1b: 43 | mined 1a: 44 | mined 1b: 14 | left 1a: 45 | left 1b: 45

46. pin asked for, just learnt; floor none; learnt 1a; latest pushed 1a
   call: 46 | chain asked anew: 30 | half a block: 94 | head answers 1st: 1a: 44 | head answers 1st: 1b: 14 | head fails 1st: 15 | pushed 1a: 9 | pushed 1b: 70 | mined 1a: 71 | mined 1b: 29 | left 1a: 46 | left 1b: 46

47. pin at 1b, pushed, a block old; floor 1b; learnt 1b; latest pushed 1b
   call: +95 | chain asked anew: 47 | half a block: 47 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4 | mined 1a: 17 | mined 1b: 47 | left 1a: 47 | left 1b: 18

48. pin at 1a, half a block old; floor 1a; learnt 1a; latest pushed 1b
   call: 48 | chain asked anew: 32 | half a block: 96 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 49 | pushed 1b: 4! | mined 1a: 48 | mined 1b: 50 | left 1a: 51 | left 1b: 48

49. pin at 1a, pushed, just learnt; floor 1a; learnt 1a; latest pushed 1b
   call: 49 | chain asked anew: 49 | half a block: 97 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 49 | pushed 1b: 4! | mined 1a: 49 | mined 1b: 50 | left 1a: 51 | left 1b: 49

50. pin at 1b, just learnt; floor 1b; learnt 1b; latest pushed 1b
   call: 50 | chain asked anew: 78 | half a block: 98 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4 | mined 1a: 17 | mined 1b: 50 | left 1a: 50 | left 1b: 18

51. no pin; floor none; learnt 1a; latest pushed 1b
   call: +99 | chain asked anew: 51 | half a block: 51 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 49 | pushed 1b: 4 | mined 1a: 17 | mined 1b: 50 | left 1a: 51 | left 1b: 51

52. pin asked for, just learnt; floor none; learnt 1b; latest pushed 1b
   call: 52 | chain asked anew: 34 | half a block: 100 | head answers 1st: 1a: 17 | head answers 1st: 1b: 50 | head fails 1st: 18 | pushed 1a: 79 | pushed 1b: 10 | mined 1a: 33 | mined 1b: 80 | left 1a: 52 | left 1b: 52

53. pin asked for, just learnt; floor 1a; learnt 1a; latest pushed none
   call: 53 | chain asked anew: 35 | half a block: 101 | head answers 1st: 1a: 5 | head answers 1st: 1b: 6 | head fails 1st: 19 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 53 | mined 1b: 12 | left 1a: 55 | left 1b: 53

54. pin at 1a, a block old; floor 1a; learnt 1a; latest pushed none
   call: +53 | chain asked anew: 19 | half a block: 54 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4! | mined 1a: 54 | mined 1b: 6 | left 1a: 21 | left 1b: 54

55. pin asked for, just learnt; floor none; learnt 1a; latest pushed none
   call: 55 | chain asked anew: 37 | half a block: 102 | head answers 1st: 1a: 5 | head answers 1st: 1b: 6 | head fails 1st: 21 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 12 | left 1a: 55 | left 1b: 55

56. pin asked for, just learnt; floor 1b; learnt 1b; latest pushed none
   call: 56 | chain asked anew: 38 | half a block: 103 | head answers 1st: 1a: 5 | head answers 1st: 1b: 6 | head fails 1st: 22 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 56 | left 1a: 56 | left 1b: 58

57. pin at 1b, a block old; floor 1b; learnt 1b; latest pushed none
   call: +56 | chain asked anew: 22 | half a block: 57 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4! | mined 1a: 5 | mined 1b: 57 | left 1a: 57 | left 1b: 24

58. pin asked for, just learnt; floor none; learnt 1b; latest pushed none
   call: 58 | chain asked anew: 40 | half a block: 104 | head answers 1st: 1a: 5 | head answers 1st: 1b: 6 | head fails 1st: 24 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 12 | left 1a: 58 | left 1b: 58

59. no pin; floor none; learnt nothing; latest pushed none; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 59 | half a block: 59 | head answers 1st: 1a: 35 | head answers 1st: 1b: 38 | head fails 1st: 7 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 64 | left 1a: 59 | left 1b: 59

60. pin asked for, half a block old; floor none; learnt nothing; latest pushed none; 1 head asked for by a pin since replaced
   call: 60 | chain asked anew: 59 | half a block: 105 | head answers 1st: 1a: 101 | head answers 1st: 1b: 103 | head fails 1st: 8 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 64 | left 1a: 60 | left 1b: 60

61. pin at 1a, pushed, just learnt; floor 1a; learnt 1a; latest pushed 1a; 2 heads asked for by a pin since replaced
   call: 61 | chain asked anew: 61 | half a block: 106 | head answers 1st: 1a: 9 | head answers 1st: 1b: 67 | head fails 1st: 9 | pushed 1a: 61 | pushed 1b: 62! | mined 1a: 61 | mined 1b: 107 | left 1a: 108 | left 1b: 61

62. pin at 1b, pushed, just learnt; floor 1b; learnt 1b; latest pushed 1b; 2 heads asked for by a pin since replaced
   call: 62 | chain asked anew: 62 | half a block: 109 | head answers 1st: 1a: 76 | head answers 1st: 1b: 10 | head fails 1st: 10 | pushed 1a: 61! | pushed 1b: 62 | mined 1a: 110 | mined 1b: 62 | left 1a: 62 | left 1b: 111

63. pin at 1a, just learnt; floor 1a; learnt 1a; latest pushed none; 2 heads asked for by a pin since replaced
   call: 63 | chain asked anew: 112 | half a block: 113 | head answers 1st: 1a: 11 | head answers 1st: 1b: 38 | head fails 1st: 11 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 64 | left 1a: 114 | left 1b: 63

64. pin at 1b, just learnt; floor 1b; learnt 1b; latest pushed none; 2 heads asked for by a pin since replaced
   call: 64 | chain asked anew: 115 | half a block: 116 | head answers 1st: 1a: 35 | head answers 1st: 1b: 12 | head fails 1st: 12 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 64 | left 1a: 64 | left 1b: 117

65. pin at 1a, pushed, a block old; floor 1a; learnt 1a; latest pushed 1a; 1 head asked for by a pin since replaced
   call: +118 | chain asked anew: 65 | half a block: 65 | head answers 1st: 1a: 41 | head answers 1st: 1b: 28 | head fails 1st: 41 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 65 | mined 1b: 29 | left 1a: 30 | left 1b: 65

66. pin asked for, just learnt; floor 1b; learnt 1b; latest pushed 1a
   call: 66 | chain asked anew: 67 | half a block: 119 | head answers 1st: 1a: 44 | head answers 1st: 1b: 14 | head fails 1st: 28 | pushed 1a: 9! | pushed 1b: 70 | mined 1a: 71 | mined 1b: 66 | left 1a: 66 | left 1b: 93

67. no pin; floor 1b; learnt 1b; latest pushed 1a; 1 head asked for by a pin since replaced
   call: +120 | chain asked anew: 67 | half a block: 67 | head answers 1st: 1a: 69 | head answers 1st: 1b: 28 | head fails 1st: 28 | pushed 1a: 9! | pushed 1b: 70 | mined 1a: 71 | mined 1b: 67 | left 1a: 67 | left 1b: 72

68. pin at 1b, half a block old; floor 1b; learnt 1b; latest pushed 1a; 1 head asked for by a pin since replaced
   call: 68 | chain asked anew: 67 | half a block: 121 | head answers 1st: 1a: 69 | head answers 1st: 1b: 42 | head fails 1st: 42 | pushed 1a: 9! | pushed 1b: 70 | mined 1a: 71 | mined 1b: 68 | left 1a: 68 | left 1b: 72

69. no pin; floor 1a; learnt 1a; latest pushed 1a
   call: +89 | chain asked anew: 69 | half a block: 69 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3 | pushed 1b: 4! | mined 1a: 69 | mined 1b: 14 | left 1a: 15 | left 1b: 69

70. pin at 1b, pushed, just learnt; floor 1b; learnt 1b; latest pushed 1a; 1 head asked for by a pin since replaced
   call: 70 | chain asked anew: 70 | half a block: 122 | head answers 1st: 1a: 69 | head answers 1st: 1b: 43 | head fails 1st: 43 | pushed 1a: 9! | pushed 1b: 70 | mined 1a: 71 | mined 1b: 70 | left 1a: 70 | left 1b: 72

71. pin at 1a, just learnt; floor 1a; learnt 1a; latest pushed 1a; 1 head asked for by a pin since replaced
   call: 71 | chain asked anew: 123 | half a block: 124 | head answers 1st: 1a: 44 | head answers 1st: 1b: 28 | head fails 1st: 44 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 71 | mined 1b: 29 | left 1a: 30 | left 1b: 71

72. no pin; floor none; learnt 1b; latest pushed 1a; 1 head asked for by a pin since replaced
   call: +125 | chain asked anew: 72 | half a block: 72 | head answers 1st: 1a: 69 | head answers 1st: 1b: 28 | head fails 1st: 45 | pushed 1a: 9 | pushed 1b: 70 | mined 1a: 71 | mined 1b: 29 | left 1a: 72 | left 1b: 72

73. pin asked for, just learnt; floor none; learnt 1a; latest pushed 1a; 1 head asked for by a pin since replaced
   call: 73 | chain asked anew: 108 | half a block: 126 | head answers 1st: 1a: 89 | head answers 1st: 1b: 66 | head fails 1st: 46 | pushed 1a: 61 | pushed 1b: 127 | mined 1a: 128 | mined 1b: 107 | left 1a: 73 | left 1b: 73

74. pin at 1b, pushed, a block old; floor 1b; learnt 1b; latest pushed 1b; 1 head asked for by a pin since replaced
   call: +129 | chain asked anew: 74 | half a block: 74 | head answers 1st: 1a: 32 | head answers 1st: 1b: 47 | head fails 1st: 47 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 33 | mined 1b: 74 | left 1a: 74 | left 1b: 34

75. pin asked for, just learnt; floor 1a; learnt 1a; latest pushed 1b
   call: 75 | chain asked anew: 76 | half a block: 130 | head answers 1st: 1a: 17 | head answers 1st: 1b: 50 | head fails 1st: 32 | pushed 1a: 79 | pushed 1b: 10! | mined 1a: 75 | mined 1b: 80 | left 1a: 99 | left 1b: 75

76. no pin; floor 1a; learnt 1a; latest pushed 1b; 1 head asked for by a pin since replaced
   call: +131 | chain asked anew: 76 | half a block: 76 | head answers 1st: 1a: 32 | head answers 1st: 1b: 78 | head fails 1st: 32 | pushed 1a: 79 | pushed 1b: 10! | mined 1a: 76 | mined 1b: 80 | left 1a: 81 | left 1b: 76

77. pin at 1a, half a block old; floor 1a; learnt 1a; latest pushed 1b; 1 head asked for by a pin since replaced
   call: 77 | chain asked anew: 76 | half a block: 132 | head answers 1st: 1a: 48 | head answers 1st: 1b: 78 | head fails 1st: 48 | pushed 1a: 79 | pushed 1b: 10! | mined 1a: 77 | mined 1b: 80 | left 1a: 81 | left 1b: 77

78. no pin; floor 1b; learnt 1b; latest pushed 1b
   call: +95 | chain asked anew: 78 | half a block: 78 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4 | mined 1a: 17 | mined 1b: 78 | left 1a: 78 | left 1b: 18

79. pin at 1a, pushed, just learnt; floor 1a; learnt 1a; latest pushed 1b; 1 head asked for by a pin since replaced
   call: 79 | chain asked anew: 79 | half a block: 133 | head answers 1st: 1a: 49 | head answers 1st: 1b: 78 | head fails 1st: 49 | pushed 1a: 79 | pushed 1b: 10! | mined 1a: 79 | mined 1b: 80 | left 1a: 81 | left 1b: 79

80. pin at 1b, just learnt; floor 1b; learnt 1b; latest pushed 1b; 1 head asked for by a pin since replaced
   call: 80 | chain asked anew: 134 | half a block: 135 | head answers 1st: 1a: 32 | head answers 1st: 1b: 50 | head fails 1st: 50 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 33 | mined 1b: 80 | left 1a: 80 | left 1b: 34

81. no pin; floor none; learnt 1a; latest pushed 1b; 1 head asked for by a pin since replaced
   call: +136 | chain asked anew: 81 | half a block: 81 | head answers 1st: 1a: 32 | head answers 1st: 1b: 78 | head fails 1st: 51 | pushed 1a: 79 | pushed 1b: 10 | mined 1a: 33 | mined 1b: 80 | left 1a: 81 | left 1b: 81

82. pin asked for, just learnt; floor none; learnt 1b; latest pushed 1b; 1 head asked for by a pin since replaced
   call: 82 | chain asked anew: 111 | half a block: 137 | head answers 1st: 1a: 75 | head answers 1st: 1b: 95 | head fails 1st: 52 | pushed 1a: 138 | pushed 1b: 62 | mined 1a: 110 | mined 1b: 139 | left 1a: 82 | left 1b: 82

83. pin asked for, just learnt; floor 1a; learnt 1a; latest pushed none; 1 head asked for by a pin since replaced
   call: 83 | chain asked anew: 112 | half a block: 140 | head answers 1st: 1a: 53 | head answers 1st: 1b: 56 | head fails 1st: 53 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 83 | mined 1b: 64 | left 1a: 85 | left 1b: 83

84. pin at 1a, a block old; floor 1a; learnt 1a; latest pushed none; 1 head asked for by a pin since replaced
   call: +83 | chain asked anew: 35 | half a block: 84 | head answers 1st: 1a: 54 | head answers 1st: 1b: 22 | head fails 1st: 54 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 84 | mined 1b: 12 | left 1a: 37 | left 1b: 84

85. pin asked for, just learnt; floor none; learnt 1a; latest pushed none; 1 head asked for by a pin since replaced
   call: 85 | chain asked anew: 114 | half a block: 141 | head answers 1st: 1a: 53 | head answers 1st: 1b: 56 | head fails 1st: 55 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 64 | left 1a: 85 | left 1b: 85

86. pin asked for, just learnt; floor 1b; learnt 1b; latest pushed none; 1 head asked for by a pin since replaced
   call: 86 | chain asked anew: 115 | half a block: 142 | head answers 1st: 1a: 53 | head answers 1st: 1b: 56 | head fails 1st: 56 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 86 | left 1a: 86 | left 1b: 88

87. pin at 1b, a block old; floor 1b; learnt 1b; latest pushed none; 1 head asked for by a pin since replaced
   call: +86 | chain asked anew: 38 | half a block: 87 | head answers 1st: 1a: 19 | head answers 1st: 1b: 57 | head fails 1st: 57 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 87 | left 1a: 87 | left 1b: 40

88. pin asked for, just learnt; floor none; learnt 1b; latest pushed none; 1 head asked for by a pin since replaced
   call: 88 | chain asked anew: 117 | half a block: 143 | head answers 1st: 1a: 53 | head answers 1st: 1b: 56 | head fails 1st: 58 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 64 | left 1a: 88 | left 1b: 88

89. pin asked for, just learnt; floor 1a; learnt 1a; latest pushed 1a
   call: 89 | chain asked anew: 123 | half a block: 144 | head answers 1st: 1a: 44 | head answers 1st: 1b: 14 | head fails 1st: 69 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 89 | mined 1b: 29 | left 1a: 46 | left 1b: 89

90. pin at 1b, a block old; floor 1b; learnt 1b; latest pushed 1a
   call: +66 | chain asked anew: 28 | half a block: 90 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 43 | mined 1a: 44 | mined 1b: 90 | left 1a: 90 | left 1b: 45

91. pin at 1b, pushed, half a block old; floor 1b; learnt 1b; latest pushed 1a
   call: 91 | chain asked anew: 91 | half a block: 145 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 43 | mined 1a: 44 | mined 1b: 91 | left 1a: 91 | left 1b: 45

92. pin at 1a, half a block old; floor 1a; learnt 1a; latest pushed 1a
   call: 92 | chain asked anew: 69 | half a block: 146 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3 | pushed 1b: 4! | mined 1a: 92 | mined 1b: 14 | left 1a: 15 | left 1b: 92

93. pin asked for, just learnt; floor none; learnt 1b; latest pushed 1a
   call: 93 | chain asked anew: 72 | half a block: 147 | head answers 1st: 1a: 44 | head answers 1st: 1b: 14 | head fails 1st: 45 | pushed 1a: 9 | pushed 1b: 70 | mined 1a: 71 | mined 1b: 29 | left 1a: 93 | left 1b: 93

94. pin asked for, half a block old; floor none; learnt 1a; latest pushed 1a
   call: 94 | chain asked anew: 30 | half a block: 148 | head answers 1st: 1a: 92 | head answers 1st: 1b: 42 | head fails 1st: 15 | pushed 1a: 9 | pushed 1b: 70 | mined 1a: 71 | mined 1b: 29 | left 1a: 94 | left 1b: 94

95. pin asked for, just learnt; floor 1b; learnt 1b; latest pushed 1b
   call: 95 | chain asked anew: 134 | half a block: 149 | head answers 1st: 1a: 17 | head answers 1st: 1b: 50 | head fails 1st: 78 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 33 | mined 1b: 95 | left 1a: 95 | left 1b: 52

96. pin at 1a, a block old; floor 1a; learnt 1a; latest pushed 1b
   call: +75 | chain asked anew: 32 | half a block: 96 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 49 | pushed 1b: 4! | mined 1a: 96 | mined 1b: 50 | left 1a: 51 | left 1b: 96

97. pin at 1a, pushed, half a block old; floor 1a; learnt 1a; latest pushed 1b
   call: 97 | chain asked anew: 97 | half a block: 150 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 49 | pushed 1b: 4! | mined 1a: 97 | mined 1b: 50 | left 1a: 51 | left 1b: 97

98. pin at 1b, half a block old; floor 1b; learnt 1b; latest pushed 1b
   call: 98 | chain asked anew: 78 | half a block: 151 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4 | mined 1a: 17 | mined 1b: 98 | left 1a: 98 | left 1b: 18

99. pin asked for, just learnt; floor none; learnt 1a; latest pushed 1b
   call: 99 | chain asked anew: 81 | half a block: 152 | head answers 1st: 1a: 17 | head answers 1st: 1b: 50 | head fails 1st: 51 | pushed 1a: 79 | pushed 1b: 10 | mined 1a: 33 | mined 1b: 80 | left 1a: 99 | left 1b: 99

100. pin asked for, half a block old; floor none; learnt 1b; latest pushed 1b
   call: 100 | chain asked anew: 34 | half a block: 153 | head answers 1st: 1a: 48 | head answers 1st: 1b: 98 | head fails 1st: 18 | pushed 1a: 79 | pushed 1b: 10 | mined 1a: 33 | mined 1b: 80 | left 1a: 100 | left 1b: 100

101. pin asked for, half a block old; floor 1a; learnt 1a; latest pushed none
   call: 101 | chain asked anew: 35 | half a block: 154 | head answers 1st: 1a: 20 | head answers 1st: 1b: 23 | head fails 1st: 19 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 101 | mined 1b: 12 | left 1a: 102 | left 1b: 101

102. pin asked for, half a block old; floor none; learnt 1a; latest pushed none
   call: 102 | chain asked anew: 37 | half a block: 155 | head answers 1st: 1a: 20 | head answers 1st: 1b: 23 | head fails 1st: 21 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 12 | left 1a: 102 | left 1b: 102

103. pin asked for, half a block old; floor 1b; learnt 1b; latest pushed none
   call: 103 | chain asked anew: 38 | half a block: 156 | head answers 1st: 1a: 20 | head answers 1st: 1b: 23 | head fails 1st: 22 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 103 | left 1a: 103 | left 1b: 104

104. pin asked for, half a block old; floor none; learnt 1b; latest pushed none
   call: 104 | chain asked anew: 40 | half a block: 157 | head answers 1st: 1a: 20 | head answers 1st: 1b: 23 | head fails 1st: 24 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 12 | left 1a: 104 | left 1b: 104

105. pin asked for, a block old; floor none; learnt nothing; latest pushed none; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 59 | half a block: 105 | head answers 1st: 1a: 154 | head answers 1st: 1b: 156 | head fails 1st: 26 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 64 | left 1a: 105 | left 1b: 105

106. pin at 1a, pushed, half a block old; floor 1a; learnt 1a; latest pushed 1a; 2 heads asked for by a pin since replaced
   call: 106 | chain asked anew: 106 | half a block: 158 | head answers 1st: 1a: 27 | head answers 1st: 1b: 67 | head fails 1st: 27 | pushed 1a: 61 | pushed 1b: 62! | mined 1a: 106 | mined 1b: 107 | left 1a: 108 | left 1b: 106

107. pin at 1b, just learnt; floor 1b; learnt 1b; latest pushed 1a; 2 heads asked for by a pin since replaced
   call: 107 | chain asked anew: 159 | half a block: 160 | head answers 1st: 1a: 123 | head answers 1st: 1b: 29 | head fails 1st: 29 | pushed 1a: 61! | pushed 1b: 127 | mined 1a: 128 | mined 1b: 107 | left 1a: 107 | left 1b: 161

108. no pin; floor none; learnt 1a; latest pushed 1a; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 108 | half a block: 108 | head answers 1st: 1a: 123 | head answers 1st: 1b: 67 | head fails 1st: 30 | pushed 1a: 61 | pushed 1b: 127 | mined 1a: 128 | mined 1b: 107 | left 1a: 108 | left 1b: 108

109. pin at 1b, pushed, half a block old; floor 1b; learnt 1b; latest pushed 1b; 2 heads asked for by a pin since replaced
   call: 109 | chain asked anew: 109 | half a block: 162 | head answers 1st: 1a: 76 | head answers 1st: 1b: 31 | head fails 1st: 31 | pushed 1a: 61! | pushed 1b: 62 | mined 1a: 110 | mined 1b: 109 | left 1a: 109 | left 1b: 111

110. pin at 1a, just learnt; floor 1a; learnt 1a; latest pushed 1b; 2 heads asked for by a pin since replaced
   call: 110 | chain asked anew: 163 | half a block: 164 | head answers 1st: 1a: 33 | head answers 1st: 1b: 134 | head fails 1st: 33 | pushed 1a: 138 | pushed 1b: 62! | mined 1a: 110 | mined 1b: 139 | left 1a: 165 | left 1b: 110

111. no pin; floor none; learnt 1b; latest pushed 1b; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 111 | half a block: 111 | head answers 1st: 1a: 76 | head answers 1st: 1b: 134 | head fails 1st: 34 | pushed 1a: 138 | pushed 1b: 62 | mined 1a: 110 | mined 1b: 139 | left 1a: 111 | left 1b: 111

112. no pin; floor 1a; learnt 1a; latest pushed none; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 112 | half a block: 112 | head answers 1st: 1a: 35 | head answers 1st: 1b: 38 | head fails 1st: 35 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 112 | mined 1b: 64 | left 1a: 114 | left 1b: 112

113. pin at 1a, half a block old; floor 1a; learnt 1a; latest pushed none; 2 heads asked for by a pin since replaced
   call: 113 | chain asked anew: 112 | half a block: 166 | head answers 1st: 1a: 36 | head answers 1st: 1b: 38 | head fails 1st: 36 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 113 | mined 1b: 64 | left 1a: 114 | left 1b: 113

114. no pin; floor none; learnt 1a; latest pushed none; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 114 | half a block: 114 | head answers 1st: 1a: 35 | head answers 1st: 1b: 38 | head fails 1st: 37 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 64 | left 1a: 114 | left 1b: 114

115. no pin; floor 1b; learnt 1b; latest pushed none; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 115 | half a block: 115 | head answers 1st: 1a: 35 | head answers 1st: 1b: 38 | head fails 1st: 38 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 115 | left 1a: 115 | left 1b: 117

116. pin at 1b, half a block old; floor 1b; learnt 1b; latest pushed none; 2 heads asked for by a pin since replaced
   call: 116 | chain asked anew: 115 | half a block: 167 | head answers 1st: 1a: 35 | head answers 1st: 1b: 39 | head fails 1st: 39 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 116 | left 1a: 116 | left 1b: 117

117. no pin; floor none; learnt 1b; latest pushed none; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 117 | half a block: 117 | head answers 1st: 1a: 35 | head answers 1st: 1b: 38 | head fails 1st: 40 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 64 | left 1a: 117 | left 1b: 117

118. pin asked for, just learnt; floor 1a; learnt 1a; latest pushed 1a; 1 head asked for by a pin since replaced
   call: 118 | chain asked anew: 168 | half a block: 169 | head answers 1st: 1a: 89 | head answers 1st: 1b: 66 | head fails 1st: 89 | pushed 1a: 61 | pushed 1b: 62! | mined 1a: 118 | mined 1b: 107 | left 1a: 73 | left 1b: 118

119. pin asked for, half a block old; floor 1b; learnt 1b; latest pushed 1a
   call: 119 | chain asked anew: 67 | half a block: 170 | head answers 1st: 1a: 92 | head answers 1st: 1b: 42 | head fails 1st: 28 | pushed 1a: 9! | pushed 1b: 70 | mined 1a: 71 | mined 1b: 119 | left 1a: 119 | left 1b: 147

120. pin asked for, just learnt; floor 1b; learnt 1b; latest pushed 1a; 1 head asked for by a pin since replaced
   call: 120 | chain asked anew: 159 | half a block: 171 | head answers 1st: 1a: 89 | head answers 1st: 1b: 66 | head fails 1st: 66 | pushed 1a: 61! | pushed 1b: 127 | mined 1a: 128 | mined 1b: 120 | left 1a: 120 | left 1b: 125

121. pin at 1b, a block old; floor 1b; learnt 1b; latest pushed 1a; 1 head asked for by a pin since replaced
   call: +120 | chain asked anew: 67 | half a block: 121 | head answers 1st: 1a: 69 | head answers 1st: 1b: 90 | head fails 1st: 90 | pushed 1a: 9! | pushed 1b: 70 | mined 1a: 71 | mined 1b: 121 | left 1a: 121 | left 1b: 72

122. pin at 1b, pushed, half a block old; floor 1b; learnt 1b; latest pushed 1a; 1 head asked for by a pin since replaced
   call: 122 | chain asked anew: 122 | half a block: 172 | head answers 1st: 1a: 69 | head answers 1st: 1b: 91 | head fails 1st: 91 | pushed 1a: 9! | pushed 1b: 70 | mined 1a: 71 | mined 1b: 122 | left 1a: 122 | left 1b: 72

123. no pin; floor 1a; learnt 1a; latest pushed 1a; 1 head asked for by a pin since replaced
   call: +118 | chain asked anew: 123 | half a block: 123 | head answers 1st: 1a: 69 | head answers 1st: 1b: 28 | head fails 1st: 69 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 123 | mined 1b: 29 | left 1a: 30 | left 1b: 123

124. pin at 1a, half a block old; floor 1a; learnt 1a; latest pushed 1a; 1 head asked for by a pin since replaced
   call: 124 | chain asked anew: 123 | half a block: 173 | head answers 1st: 1a: 92 | head answers 1st: 1b: 28 | head fails 1st: 92 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 124 | mined 1b: 29 | left 1a: 30 | left 1b: 124

125. pin asked for, just learnt; floor none; learnt 1b; latest pushed 1a; 1 head asked for by a pin since replaced
   call: 125 | chain asked anew: 161 | half a block: 174 | head answers 1st: 1a: 89 | head answers 1st: 1b: 66 | head fails 1st: 93 | pushed 1a: 61 | pushed 1b: 127 | mined 1a: 128 | mined 1b: 107 | left 1a: 125 | left 1b: 125

126. pin asked for, half a block old; floor none; learnt 1a; latest pushed 1a; 1 head asked for by a pin since replaced
   call: 126 | chain asked anew: 108 | half a block: 175 | head answers 1st: 1a: 144 | head answers 1st: 1b: 119 | head fails 1st: 94 | pushed 1a: 61 | pushed 1b: 127 | mined 1a: 128 | mined 1b: 107 | left 1a: 126 | left 1b: 126

127. pin at 1b, pushed, just learnt; floor 1b; learnt 1b; latest pushed 1a; 2 heads asked for by a pin since replaced
   call: 127 | chain asked anew: 127 | half a block: 176 | head answers 1st: 1a: 123 | head answers 1st: 1b: 70 | head fails 1st: 70 | pushed 1a: 61! | pushed 1b: 127 | mined 1a: 128 | mined 1b: 127 | left 1a: 127 | left 1b: 161

128. pin at 1a, just learnt; floor 1a; learnt 1a; latest pushed 1a; 2 heads asked for by a pin since replaced
   call: 128 | chain asked anew: 168 | half a block: 177 | head answers 1st: 1a: 71 | head answers 1st: 1b: 67 | head fails 1st: 71 | pushed 1a: 61 | pushed 1b: 62! | mined 1a: 128 | mined 1b: 107 | left 1a: 108 | left 1b: 128

129. pin asked for, just learnt; floor 1b; learnt 1b; latest pushed 1b; 1 head asked for by a pin since replaced
   call: 129 | chain asked anew: 178 | half a block: 179 | head answers 1st: 1a: 75 | head answers 1st: 1b: 95 | head fails 1st: 95 | pushed 1a: 61! | pushed 1b: 62 | mined 1a: 110 | mined 1b: 129 | left 1a: 129 | left 1b: 82

130. pin asked for, half a block old; floor 1a; learnt 1a; latest pushed 1b
   call: 130 | chain asked anew: 76 | half a block: 180 | head answers 1st: 1a: 48 | head answers 1st: 1b: 98 | head fails 1st: 32 | pushed 1a: 79 | pushed 1b: 10! | mined 1a: 130 | mined 1b: 80 | left 1a: 152 | left 1b: 130

131. pin asked for, just learnt; floor 1a; learnt 1a; latest pushed 1b; 1 head asked for by a pin since replaced
   call: 131 | chain asked anew: 163 | half a block: 181 | head answers 1st: 1a: 75 | head answers 1st: 1b: 95 | head fails 1st: 75 | pushed 1a: 138 | pushed 1b: 62! | mined 1a: 131 | mined 1b: 139 | left 1a: 136 | left 1b: 131

132. pin at 1a, a block old; floor 1a; learnt 1a; latest pushed 1b; 1 head asked for by a pin since replaced
   call: +131 | chain asked anew: 76 | half a block: 132 | head answers 1st: 1a: 96 | head answers 1st: 1b: 78 | head fails 1st: 96 | pushed 1a: 79 | pushed 1b: 10! | mined 1a: 132 | mined 1b: 80 | left 1a: 81 | left 1b: 132

133. pin at 1a, pushed, half a block old; floor 1a; learnt 1a; latest pushed 1b; 1 head asked for by a pin since replaced
   call: 133 | chain asked anew: 133 | half a block: 182 | head answers 1st: 1a: 97 | head answers 1st: 1b: 78 | head fails 1st: 97 | pushed 1a: 79 | pushed 1b: 10! | mined 1a: 133 | mined 1b: 80 | left 1a: 81 | left 1b: 133

134. no pin; floor 1b; learnt 1b; latest pushed 1b; 1 head asked for by a pin since replaced
   call: +129 | chain asked anew: 134 | half a block: 134 | head answers 1st: 1a: 32 | head answers 1st: 1b: 78 | head fails 1st: 78 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 33 | mined 1b: 134 | left 1a: 134 | left 1b: 34

135. pin at 1b, half a block old; floor 1b; learnt 1b; latest pushed 1b; 1 head asked for by a pin since replaced
   call: 135 | chain asked anew: 134 | half a block: 183 | head answers 1st: 1a: 32 | head answers 1st: 1b: 98 | head fails 1st: 98 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 33 | mined 1b: 135 | left 1a: 135 | left 1b: 34

136. pin asked for, just learnt; floor none; learnt 1a; latest pushed 1b; 1 head asked for by a pin since replaced
   call: 136 | chain asked anew: 165 | half a block: 184 | head answers 1st: 1a: 75 | head answers 1st: 1b: 95 | head fails 1st: 99 | pushed 1a: 138 | pushed 1b: 62 | mined 1a: 110 | mined 1b: 139 | left 1a: 136 | left 1b: 136

137. pin asked for, half a block old; floor none; learnt 1b; latest pushed 1b; 1 head asked for by a pin since replaced
   call: 137 | chain asked anew: 111 | half a block: 185 | head answers 1st: 1a: 130 | head answers 1st: 1b: 149 | head fails 1st: 100 | pushed 1a: 138 | pushed 1b: 62 | mined 1a: 110 | mined 1b: 139 | left 1a: 137 | left 1b: 137

138. pin at 1a, pushed, just learnt; floor 1a; learnt 1a; latest pushed 1b; 2 heads asked for by a pin since replaced
   call: 138 | chain asked anew: 138 | half a block: 186 | head answers 1st: 1a: 79 | head answers 1st: 1b: 134 | head fails 1st: 79 | pushed 1a: 138 | pushed 1b: 62! | mined 1a: 138 | mined 1b: 139 | left 1a: 165 | left 1b: 138

139. pin at 1b, just learnt; floor 1b; learnt 1b; latest pushed 1b; 2 heads asked for by a pin since replaced
   call: 139 | chain asked anew: 178 | half a block: 187 | head answers 1st: 1a: 76 | head answers 1st: 1b: 80 | head fails 1st: 80 | pushed 1a: 61! | pushed 1b: 62 | mined 1a: 110 | mined 1b: 139 | left 1a: 139 | left 1b: 111

140. pin asked for, half a block old; floor 1a; learnt 1a; latest pushed none; 1 head asked for by a pin since replaced
   call: 140 | chain asked anew: 112 | half a block: 188 | head answers 1st: 1a: 101 | head answers 1st: 1b: 103 | head fails 1st: 101 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 140 | mined 1b: 64 | left 1a: 141 | left 1b: 140

141. pin asked for, half a block old; floor none; learnt 1a; latest pushed none; 1 head asked for by a pin since replaced
   call: 141 | chain asked anew: 114 | half a block: 189 | head answers 1st: 1a: 101 | head answers 1st: 1b: 103 | head fails 1st: 102 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 64 | left 1a: 141 | left 1b: 141

142. pin asked for, half a block old; floor 1b; learnt 1b; latest pushed none; 1 head asked for by a pin since replaced
   call: 142 | chain asked anew: 115 | half a block: 190 | head answers 1st: 1a: 101 | head answers 1st: 1b: 103 | head fails 1st: 103 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 142 | left 1a: 142 | left 1b: 143

143. pin asked for, half a block old; floor none; learnt 1b; latest pushed none; 1 head asked for by a pin since replaced
   call: 143 | chain asked anew: 117 | half a block: 191 | head answers 1st: 1a: 101 | head answers 1st: 1b: 103 | head fails 1st: 104 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 64 | left 1a: 143 | left 1b: 143

144. pin asked for, half a block old; floor 1a; learnt 1a; latest pushed 1a
   call: 144 | chain asked anew: 123 | half a block: 192 | head answers 1st: 1a: 92 | head answers 1st: 1b: 42 | head fails 1st: 69 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 144 | mined 1b: 29 | left 1a: 94 | left 1b: 144

145. pin at 1b, pushed, a block old; floor 1b; learnt 1b; latest pushed 1a
   call: +66 | chain asked anew: 145 | half a block: 145 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 43 | mined 1a: 44 | mined 1b: 145 | left 1a: 145 | left 1b: 45

146. pin at 1a, a block old; floor 1a; learnt 1a; latest pushed 1a
   call: +89 | chain asked anew: 69 | half a block: 146 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3 | pushed 1b: 4! | mined 1a: 146 | mined 1b: 14 | left 1a: 15 | left 1b: 146

147. pin asked for, half a block old; floor none; learnt 1b; latest pushed 1a
   call: 147 | chain asked anew: 72 | half a block: 193 | head answers 1st: 1a: 92 | head answers 1st: 1b: 42 | head fails 1st: 45 | pushed 1a: 9 | pushed 1b: 70 | mined 1a: 71 | mined 1b: 29 | left 1a: 147 | left 1b: 147

148. pin asked for, a block old; floor none; learnt 1a; latest pushed 1a
   call: +73 | chain asked anew: 30 | half a block: 148 | head answers 1st: 1a: 146 | head answers 1st: 1b: 90 | head fails 1st: 15 | pushed 1a: 9 | pushed 1b: 70 | mined 1a: 71 | mined 1b: 29 | left 1a: 148 | left 1b: 148

149. pin asked for, half a block old; floor 1b; learnt 1b; latest pushed 1b
   call: 149 | chain asked anew: 134 | half a block: 194 | head answers 1st: 1a: 48 | head answers 1st: 1b: 98 | head fails 1st: 78 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 33 | mined 1b: 149 | left 1a: 149 | left 1b: 100

150. pin at 1a, pushed, a block old; floor 1a; learnt 1a; latest pushed 1b
   call: +75 | chain asked anew: 150 | half a block: 150 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 49 | pushed 1b: 4! | mined 1a: 150 | mined 1b: 50 | left 1a: 51 | left 1b: 150

151. pin at 1b, a block old; floor 1b; learnt 1b; latest pushed 1b
   call: +95 | chain asked anew: 78 | half a block: 151 | head answers 1st: 1a: can't | head answers 1st: 1b: can't | head fails 1st: can't | pushed 1a: 3! | pushed 1b: 4 | mined 1a: 17 | mined 1b: 151 | left 1a: 151 | left 1b: 18

152. pin asked for, half a block old; floor none; learnt 1a; latest pushed 1b
   call: 152 | chain asked anew: 81 | half a block: 195 | head answers 1st: 1a: 48 | head answers 1st: 1b: 98 | head fails 1st: 51 | pushed 1a: 79 | pushed 1b: 10 | mined 1a: 33 | mined 1b: 80 | left 1a: 152 | left 1b: 152

153. pin asked for, a block old; floor none; learnt 1b; latest pushed 1b
   call: +82 | chain asked anew: 34 | half a block: 153 | head answers 1st: 1a: 96 | head answers 1st: 1b: 151 | head fails 1st: 18 | pushed 1a: 79 | pushed 1b: 10 | mined 1a: 33 | mined 1b: 80 | left 1a: 153 | left 1b: 153

154. pin asked for, a block old; floor 1a; learnt 1a; latest pushed none
   call: +83 | chain asked anew: 35 | half a block: 154 | head answers 1st: 1a: 54 | head answers 1st: 1b: 57 | head fails 1st: 19 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 154 | mined 1b: 12 | left 1a: 155 | left 1b: 154

155. pin asked for, a block old; floor none; learnt 1a; latest pushed none
   call: +85 | chain asked anew: 37 | half a block: 155 | head answers 1st: 1a: 54 | head answers 1st: 1b: 57 | head fails 1st: 21 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 12 | left 1a: 155 | left 1b: 155

156. pin asked for, a block old; floor 1b; learnt 1b; latest pushed none
   call: +86 | chain asked anew: 38 | half a block: 156 | head answers 1st: 1a: 54 | head answers 1st: 1b: 57 | head fails 1st: 22 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 156 | left 1a: 156 | left 1b: 157

157. pin asked for, a block old; floor none; learnt 1b; latest pushed none
   call: +88 | chain asked anew: 40 | half a block: 157 | head answers 1st: 1a: 54 | head answers 1st: 1b: 57 | head fails 1st: 24 | pushed 1a: 9! | pushed 1b: 10! | mined 1a: 11 | mined 1b: 12 | left 1a: 157 | left 1b: 157

158. pin at 1a, pushed, a block old; floor 1a; learnt 1a; latest pushed 1a; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 158 | half a block: 158 | head answers 1st: 1a: 65 | head answers 1st: 1b: 67 | head fails 1st: 65 | pushed 1a: 61 | pushed 1b: 62! | mined 1a: 158 | mined 1b: 107 | left 1a: 108 | left 1b: 158

159. no pin; floor 1b; learnt 1b; latest pushed 1a; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 159 | half a block: 159 | head answers 1st: 1a: 123 | head answers 1st: 1b: 67 | head fails 1st: 67 | pushed 1a: 61! | pushed 1b: 127 | mined 1a: 128 | mined 1b: 159 | left 1a: 159 | left 1b: 161

160. pin at 1b, half a block old; floor 1b; learnt 1b; latest pushed 1a; 2 heads asked for by a pin since replaced
   call: 160 | chain asked anew: 159 | half a block: 196 | head answers 1st: 1a: 123 | head answers 1st: 1b: 68 | head fails 1st: 68 | pushed 1a: 61! | pushed 1b: 127 | mined 1a: 128 | mined 1b: 160 | left 1a: 160 | left 1b: 161

161. no pin; floor none; learnt 1b; latest pushed 1a; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 161 | half a block: 161 | head answers 1st: 1a: 123 | head answers 1st: 1b: 67 | head fails 1st: 72 | pushed 1a: 61 | pushed 1b: 127 | mined 1a: 128 | mined 1b: 107 | left 1a: 161 | left 1b: 161

162. pin at 1b, pushed, a block old; floor 1b; learnt 1b; latest pushed 1b; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 162 | half a block: 162 | head answers 1st: 1a: 76 | head answers 1st: 1b: 74 | head fails 1st: 74 | pushed 1a: 61! | pushed 1b: 62 | mined 1a: 110 | mined 1b: 162 | left 1a: 162 | left 1b: 111

163. no pin; floor 1a; learnt 1a; latest pushed 1b; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 163 | half a block: 163 | head answers 1st: 1a: 76 | head answers 1st: 1b: 134 | head fails 1st: 76 | pushed 1a: 138 | pushed 1b: 62! | mined 1a: 163 | mined 1b: 139 | left 1a: 165 | left 1b: 163

164. pin at 1a, half a block old; floor 1a; learnt 1a; latest pushed 1b; 2 heads asked for by a pin since replaced
   call: 164 | chain asked anew: 163 | half a block: 197 | head answers 1st: 1a: 77 | head answers 1st: 1b: 134 | head fails 1st: 77 | pushed 1a: 138 | pushed 1b: 62! | mined 1a: 164 | mined 1b: 139 | left 1a: 165 | left 1b: 164

165. no pin; floor none; learnt 1a; latest pushed 1b; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 165 | half a block: 165 | head answers 1st: 1a: 76 | head answers 1st: 1b: 134 | head fails 1st: 81 | pushed 1a: 138 | pushed 1b: 62 | mined 1a: 110 | mined 1b: 139 | left 1a: 165 | left 1b: 165

166. pin at 1a, a block old; floor 1a; learnt 1a; latest pushed none; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 112 | half a block: 166 | head answers 1st: 1a: 84 | head answers 1st: 1b: 38 | head fails 1st: 84 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 166 | mined 1b: 64 | left 1a: 114 | left 1b: 166

167. pin at 1b, a block old; floor 1b; learnt 1b; latest pushed none; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 115 | half a block: 167 | head answers 1st: 1a: 35 | head answers 1st: 1b: 87 | head fails 1st: 87 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 167 | left 1a: 167 | left 1b: 117

168. no pin; floor 1a; learnt 1a; latest pushed 1a; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 168 | half a block: 168 | head answers 1st: 1a: 123 | head answers 1st: 1b: 67 | head fails 1st: 123 | pushed 1a: 61 | pushed 1b: 62! | mined 1a: 168 | mined 1b: 107 | left 1a: 108 | left 1b: 168

169. pin asked for, half a block old; floor 1a; learnt 1a; latest pushed 1a; 1 head asked for by a pin since replaced
   call: 169 | chain asked anew: 168 | half a block: 198 | head answers 1st: 1a: 144 | head answers 1st: 1b: 119 | head fails 1st: 144 | pushed 1a: 61 | pushed 1b: 62! | mined 1a: 169 | mined 1b: 107 | left 1a: 126 | left 1b: 169

170. pin asked for, a block old; floor 1b; learnt 1b; latest pushed 1a
   call: +120 | chain asked anew: 67 | half a block: 170 | head answers 1st: 1a: 146 | head answers 1st: 1b: 90 | head fails 1st: 28 | pushed 1a: 9! | pushed 1b: 70 | mined 1a: 71 | mined 1b: 170 | left 1a: 170 | left 1b: 193

171. pin asked for, half a block old; floor 1b; learnt 1b; latest pushed 1a; 1 head asked for by a pin since replaced
   call: 171 | chain asked anew: 159 | half a block: 199 | head answers 1st: 1a: 144 | head answers 1st: 1b: 119 | head fails 1st: 119 | pushed 1a: 61! | pushed 1b: 127 | mined 1a: 128 | mined 1b: 171 | left 1a: 171 | left 1b: 174

172. pin at 1b, pushed, a block old; floor 1b; learnt 1b; latest pushed 1a; 1 head asked for by a pin since replaced
   call: +120 | chain asked anew: 172 | half a block: 172 | head answers 1st: 1a: 69 | head answers 1st: 1b: 145 | head fails 1st: 145 | pushed 1a: 9! | pushed 1b: 70 | mined 1a: 71 | mined 1b: 172 | left 1a: 172 | left 1b: 72

173. pin at 1a, a block old; floor 1a; learnt 1a; latest pushed 1a; 1 head asked for by a pin since replaced
   call: +118 | chain asked anew: 123 | half a block: 173 | head answers 1st: 1a: 146 | head answers 1st: 1b: 28 | head fails 1st: 146 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 173 | mined 1b: 29 | left 1a: 30 | left 1b: 173

174. pin asked for, half a block old; floor none; learnt 1b; latest pushed 1a; 1 head asked for by a pin since replaced
   call: 174 | chain asked anew: 161 | half a block: 200 | head answers 1st: 1a: 144 | head answers 1st: 1b: 119 | head fails 1st: 147 | pushed 1a: 61 | pushed 1b: 127 | mined 1a: 128 | mined 1b: 107 | left 1a: 174 | left 1b: 174

175. pin asked for, a block old; floor none; learnt 1a; latest pushed 1a; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 108 | half a block: 175 | head answers 1st: 1a: 192 | head answers 1st: 1b: 170 | head fails 1st: 148 | pushed 1a: 61 | pushed 1b: 127 | mined 1a: 128 | mined 1b: 107 | left 1a: 175 | left 1b: 175

176. pin at 1b, pushed, half a block old; floor 1b; learnt 1b; latest pushed 1a; 2 heads asked for by a pin since replaced
   call: 176 | chain asked anew: 176 | half a block: 201 | head answers 1st: 1a: 123 | head answers 1st: 1b: 122 | head fails 1st: 122 | pushed 1a: 61! | pushed 1b: 127 | mined 1a: 128 | mined 1b: 176 | left 1a: 176 | left 1b: 161

177. pin at 1a, half a block old; floor 1a; learnt 1a; latest pushed 1a; 2 heads asked for by a pin since replaced
   call: 177 | chain asked anew: 168 | half a block: 202 | head answers 1st: 1a: 124 | head answers 1st: 1b: 67 | head fails 1st: 124 | pushed 1a: 61 | pushed 1b: 62! | mined 1a: 177 | mined 1b: 107 | left 1a: 108 | left 1b: 177

178. no pin; floor 1b; learnt 1b; latest pushed 1b; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 178 | half a block: 178 | head answers 1st: 1a: 76 | head answers 1st: 1b: 134 | head fails 1st: 134 | pushed 1a: 61! | pushed 1b: 62 | mined 1a: 110 | mined 1b: 178 | left 1a: 178 | left 1b: 111

179. pin asked for, half a block old; floor 1b; learnt 1b; latest pushed 1b; 1 head asked for by a pin since replaced
   call: 179 | chain asked anew: 178 | half a block: 203 | head answers 1st: 1a: 130 | head answers 1st: 1b: 149 | head fails 1st: 149 | pushed 1a: 61! | pushed 1b: 62 | mined 1a: 110 | mined 1b: 179 | left 1a: 179 | left 1b: 137

180. pin asked for, a block old; floor 1a; learnt 1a; latest pushed 1b
   call: +131 | chain asked anew: 76 | half a block: 180 | head answers 1st: 1a: 96 | head answers 1st: 1b: 151 | head fails 1st: 32 | pushed 1a: 79 | pushed 1b: 10! | mined 1a: 180 | mined 1b: 80 | left 1a: 195 | left 1b: 180

181. pin asked for, half a block old; floor 1a; learnt 1a; latest pushed 1b; 1 head asked for by a pin since replaced
   call: 181 | chain asked anew: 163 | half a block: 204 | head answers 1st: 1a: 130 | head answers 1st: 1b: 149 | head fails 1st: 130 | pushed 1a: 138 | pushed 1b: 62! | mined 1a: 181 | mined 1b: 139 | left 1a: 184 | left 1b: 181

182. pin at 1a, pushed, a block old; floor 1a; learnt 1a; latest pushed 1b; 1 head asked for by a pin since replaced
   call: +131 | chain asked anew: 182 | half a block: 182 | head answers 1st: 1a: 150 | head answers 1st: 1b: 78 | head fails 1st: 150 | pushed 1a: 79 | pushed 1b: 10! | mined 1a: 182 | mined 1b: 80 | left 1a: 81 | left 1b: 182

183. pin at 1b, a block old; floor 1b; learnt 1b; latest pushed 1b; 1 head asked for by a pin since replaced
   call: +129 | chain asked anew: 134 | half a block: 183 | head answers 1st: 1a: 32 | head answers 1st: 1b: 151 | head fails 1st: 151 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 33 | mined 1b: 183 | left 1a: 183 | left 1b: 34

184. pin asked for, half a block old; floor none; learnt 1a; latest pushed 1b; 1 head asked for by a pin since replaced
   call: 184 | chain asked anew: 165 | half a block: 205 | head answers 1st: 1a: 130 | head answers 1st: 1b: 149 | head fails 1st: 152 | pushed 1a: 138 | pushed 1b: 62 | mined 1a: 110 | mined 1b: 139 | left 1a: 184 | left 1b: 184

185. pin asked for, a block old; floor none; learnt 1b; latest pushed 1b; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 111 | half a block: 185 | head answers 1st: 1a: 180 | head answers 1st: 1b: 194 | head fails 1st: 153 | pushed 1a: 138 | pushed 1b: 62 | mined 1a: 110 | mined 1b: 139 | left 1a: 185 | left 1b: 185

186. pin at 1a, pushed, half a block old; floor 1a; learnt 1a; latest pushed 1b; 2 heads asked for by a pin since replaced
   call: 186 | chain asked anew: 186 | half a block: 206 | head answers 1st: 1a: 133 | head answers 1st: 1b: 134 | head fails 1st: 133 | pushed 1a: 138 | pushed 1b: 62! | mined 1a: 186 | mined 1b: 139 | left 1a: 165 | left 1b: 186

187. pin at 1b, half a block old; floor 1b; learnt 1b; latest pushed 1b; 2 heads asked for by a pin since replaced
   call: 187 | chain asked anew: 178 | half a block: 207 | head answers 1st: 1a: 76 | head answers 1st: 1b: 135 | head fails 1st: 135 | pushed 1a: 61! | pushed 1b: 62 | mined 1a: 110 | mined 1b: 187 | left 1a: 187 | left 1b: 111

188. pin asked for, a block old; floor 1a; learnt 1a; latest pushed none; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 112 | half a block: 188 | head answers 1st: 1a: 154 | head answers 1st: 1b: 156 | head fails 1st: 154 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 188 | mined 1b: 64 | left 1a: 189 | left 1b: 188

189. pin asked for, a block old; floor none; learnt 1a; latest pushed none; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 114 | half a block: 189 | head answers 1st: 1a: 154 | head answers 1st: 1b: 156 | head fails 1st: 155 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 64 | left 1a: 189 | left 1b: 189

190. pin asked for, a block old; floor 1b; learnt 1b; latest pushed none; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 115 | half a block: 190 | head answers 1st: 1a: 154 | head answers 1st: 1b: 156 | head fails 1st: 156 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 190 | left 1a: 190 | left 1b: 191

191. pin asked for, a block old; floor none; learnt 1b; latest pushed none; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 117 | half a block: 191 | head answers 1st: 1a: 154 | head answers 1st: 1b: 156 | head fails 1st: 157 | pushed 1a: 61! | pushed 1b: 62! | mined 1a: 63 | mined 1b: 64 | left 1a: 191 | left 1b: 191

192. pin asked for, a block old; floor 1a; learnt 1a; latest pushed 1a
   call: +118 | chain asked anew: 123 | half a block: 192 | head answers 1st: 1a: 146 | head answers 1st: 1b: 90 | head fails 1st: 69 | pushed 1a: 9 | pushed 1b: 10! | mined 1a: 192 | mined 1b: 29 | left 1a: 148 | left 1b: 192

193. pin asked for, a block old; floor none; learnt 1b; latest pushed 1a
   call: +125 | chain asked anew: 72 | half a block: 193 | head answers 1st: 1a: 146 | head answers 1st: 1b: 90 | head fails 1st: 45 | pushed 1a: 9 | pushed 1b: 70 | mined 1a: 71 | mined 1b: 29 | left 1a: 193 | left 1b: 193

194. pin asked for, a block old; floor 1b; learnt 1b; latest pushed 1b
   call: +129 | chain asked anew: 134 | half a block: 194 | head answers 1st: 1a: 96 | head answers 1st: 1b: 151 | head fails 1st: 78 | pushed 1a: 9! | pushed 1b: 10 | mined 1a: 33 | mined 1b: 194 | left 1a: 194 | left 1b: 153

195. pin asked for, a block old; floor none; learnt 1a; latest pushed 1b
   call: +136 | chain asked anew: 81 | half a block: 195 | head answers 1st: 1a: 96 | head answers 1st: 1b: 151 | head fails 1st: 51 | pushed 1a: 79 | pushed 1b: 10 | mined 1a: 33 | mined 1b: 80 | left 1a: 195 | left 1b: 195

196. pin at 1b, a block old; floor 1b; learnt 1b; latest pushed 1a; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 159 | half a block: 196 | head answers 1st: 1a: 123 | head answers 1st: 1b: 121 | head fails 1st: 121 | pushed 1a: 61! | pushed 1b: 127 | mined 1a: 128 | mined 1b: 196 | left 1a: 196 | left 1b: 161

197. pin at 1a, a block old; floor 1a; learnt 1a; latest pushed 1b; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 163 | half a block: 197 | head answers 1st: 1a: 132 | head answers 1st: 1b: 134 | head fails 1st: 132 | pushed 1a: 138 | pushed 1b: 62! | mined 1a: 197 | mined 1b: 139 | left 1a: 165 | left 1b: 197

198. pin asked for, a block old; floor 1a; learnt 1a; latest pushed 1a; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 168 | half a block: 198 | head answers 1st: 1a: 192 | head answers 1st: 1b: 170 | head fails 1st: 192 | pushed 1a: 61 | pushed 1b: 62! | mined 1a: 198 | mined 1b: 107 | left 1a: 175 | left 1b: 198

199. pin asked for, a block old; floor 1b; learnt 1b; latest pushed 1a; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 159 | half a block: 199 | head answers 1st: 1a: 192 | head answers 1st: 1b: 170 | head fails 1st: 170 | pushed 1a: 61! | pushed 1b: 127 | mined 1a: 128 | mined 1b: 199 | left 1a: 199 | left 1b: 200

200. pin asked for, a block old; floor none; learnt 1b; latest pushed 1a; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 161 | half a block: 200 | head answers 1st: 1a: 192 | head answers 1st: 1b: 170 | head fails 1st: 193 | pushed 1a: 61 | pushed 1b: 127 | mined 1a: 128 | mined 1b: 107 | left 1a: 200 | left 1b: 200

201. pin at 1b, pushed, a block old; floor 1b; learnt 1b; latest pushed 1a; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 201 | half a block: 201 | head answers 1st: 1a: 123 | head answers 1st: 1b: 172 | head fails 1st: 172 | pushed 1a: 61! | pushed 1b: 127 | mined 1a: 128 | mined 1b: 201 | left 1a: 201 | left 1b: 161

202. pin at 1a, a block old; floor 1a; learnt 1a; latest pushed 1a; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 168 | half a block: 202 | head answers 1st: 1a: 173 | head answers 1st: 1b: 67 | head fails 1st: 173 | pushed 1a: 61 | pushed 1b: 62! | mined 1a: 202 | mined 1b: 107 | left 1a: 108 | left 1b: 202

203. pin asked for, a block old; floor 1b; learnt 1b; latest pushed 1b; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 178 | half a block: 203 | head answers 1st: 1a: 180 | head answers 1st: 1b: 194 | head fails 1st: 194 | pushed 1a: 61! | pushed 1b: 62 | mined 1a: 110 | mined 1b: 203 | left 1a: 203 | left 1b: 185

204. pin asked for, a block old; floor 1a; learnt 1a; latest pushed 1b; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 163 | half a block: 204 | head answers 1st: 1a: 180 | head answers 1st: 1b: 194 | head fails 1st: 180 | pushed 1a: 138 | pushed 1b: 62! | mined 1a: 204 | mined 1b: 139 | left 1a: 205 | left 1b: 204

205. pin asked for, a block old; floor none; learnt 1a; latest pushed 1b; 1 head asked for by a pin since replaced
   call: can't | chain asked anew: 165 | half a block: 205 | head answers 1st: 1a: 180 | head answers 1st: 1b: 194 | head fails 1st: 195 | pushed 1a: 138 | pushed 1b: 62 | mined 1a: 110 | mined 1b: 139 | left 1a: 205 | left 1b: 205

206. pin at 1a, pushed, a block old; floor 1a; learnt 1a; latest pushed 1b; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 206 | half a block: 206 | head answers 1st: 1a: 182 | head answers 1st: 1b: 134 | head fails 1st: 182 | pushed 1a: 138 | pushed 1b: 62! | mined 1a: 206 | mined 1b: 139 | left 1a: 165 | left 1b: 206

207. pin at 1b, a block old; floor 1b; learnt 1b; latest pushed 1b; 2 heads asked for by a pin since replaced
   call: can't | chain asked anew: 178 | half a block: 207 | head answers 1st: 1a: 76 | head answers 1st: 1b: 183 | head fails 1st: 183 | pushed 1a: 61! | pushed 1b: 62 | mined 1a: 110 | mined 1b: 207 | left 1a: 207 | left 1b: 111
```
