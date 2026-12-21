# A Web3Value with no options

Every standing it can be in, numbered, with what whoever looks at it finds, and the standing each event leads to (`+` where the event begins a read). Printed by `valueTable.svelte.test.ts` from `valueModel.ts`.

```text
1. not shown, arguments, holds nothing, never read, read: none
   looks: current none, not loading, not being read, no error, undated
   show: +2 | leave: can't | no args: 3 | args A: can't | block: 1 | transaction: 1 | lands A: can't | fails A: can't | refresh(): +4 | freshValue(): +4 | loadedValue(): +4

2. shown, arguments, holds nothing, never read, read: running
   looks: current none, loading, being read, no error, undated
   show: can't | leave: 4 | no args: 5 | args A: can't | block: 2 | transaction: +2 | lands A: 6 | fails A: 7 | refresh(): 2 | freshValue(): +2 | loadedValue(): 2

3. not shown, no arguments, holds nothing, never read, read: none
   looks: current none, not loading, not being read, no error, undated
   show: 8 | leave: can't | no args: can't | args A: 1 | block: 3 | transaction: 3 | lands A: can't | fails A: can't | refresh(): 3 | freshValue(): 3 | loadedValue(): 3

4. not shown, arguments, holds nothing, never read, read: running
   looks: current none, loading, being read, no error, undated
   show: 2 | leave: can't | no args: 9 | args A: can't | block: 4 | transaction: 10 | lands A: 11 | fails A: 12 | refresh(): 4 | freshValue(): +4 | loadedValue(): 4

5. shown, no arguments, holds nothing, never read, read: running
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 9 | no args: can't | args A: 2 | block: 5 | transaction: 13 | lands A: 14 | fails A: 15 | refresh(): 5 | freshValue(): 5 | loadedValue(): 5

6. shown, arguments, holds good, last read landed, read: none
   looks: current of read 1, not loading, not being read, no error, dated
   show: can't | leave: 11 | no args: 14 | args A: can't | block: +16 | transaction: +17 | lands A: can't | fails A: can't | refresh(): +18 | freshValue(): +18 | loadedValue(): 6

7. shown, arguments, holds nothing, last read failed, read: none
   looks: current none, not loading, not being read, error, undated
   show: can't | leave: 12 | no args: 15 | args A: can't | block: +19 | transaction: +19 | lands A: can't | fails A: can't | refresh(): +19 | freshValue(): +19 | loadedValue(): +19

8. shown, no arguments, holds nothing, never read, read: none
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 3 | no args: can't | args A: +2 | block: 8 | transaction: 8 | lands A: can't | fails A: can't | refresh(): 8 | freshValue(): 8 | loadedValue(): 8

9. not shown, no arguments, holds nothing, never read, read: running
   looks: current none, not loading, not being read, no error, undated
   show: 5 | leave: can't | no args: can't | args A: 4 | block: 9 | transaction: 20 | lands A: 21 | fails A: 22 | refresh(): 9 | freshValue(): 9 | loadedValue(): 9

10. not shown, arguments, holds nothing, never read, read: from before
   looks: current none, loading, being read, no error, undated
   show: +2 | leave: can't | no args: 20 | args A: can't | block: 10 | transaction: 10 | lands A: 23 | fails A: 12 | refresh(): +4 | freshValue(): +4 | loadedValue(): +4

11. not shown, arguments, holds good, last read landed, read: none
   looks: current of read 1, not loading, not being read, no error, dated
   show: 6 | leave: can't | no args: 21 | args A: can't | block: 24 | transaction: 23 | lands A: can't | fails A: can't | refresh(): +25 | freshValue(): +25 | loadedValue(): 11

12. not shown, arguments, holds nothing, last read failed, read: none
   looks: current none, not loading, not being read, error, undated
   show: +19 | leave: can't | no args: 22 | args A: can't | block: 12 | transaction: 12 | lands A: can't | fails A: can't | refresh(): +26 | freshValue(): +26 | loadedValue(): +26

13. shown, no arguments, holds nothing, never read, read: from before
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 20 | no args: can't | args A: +2 | block: 13 | transaction: 13 | lands A: 27 | fails A: 15 | refresh(): 13 | freshValue(): 13 | loadedValue(): 13

14. shown, no arguments, holds good, last read landed, read: none
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 21 | no args: can't | args A: 6 | block: 28 | transaction: 27 | lands A: can't | fails A: can't | refresh(): 14 | freshValue(): 14 | loadedValue(): 14

15. shown, no arguments, holds nothing, last read failed, read: none
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 22 | no args: can't | args A: +19 | block: 15 | transaction: 15 | lands A: can't | fails A: can't | refresh(): 15 | freshValue(): 15 | loadedValue(): 15

16. shown, arguments, holds old, last read landed, read: running
   looks: current of read 1, not loading, being read, no error, dated
   show: can't | leave: 29 | no args: 30 | args A: can't | block: 16 | transaction: +17 | lands A: 6 | fails A: 31 | refresh(): 16 | freshValue(): +16 | loadedValue(): 16

17. shown, arguments, holds outdated, last read landed, read: running
   looks: current of read 1, not loading, being read, no error, dated
   show: can't | leave: 32 | no args: 33 | args A: can't | block: 17 | transaction: +17 | lands A: 6 | fails A: 34 | refresh(): 17 | freshValue(): +17 | loadedValue(): 17

18. shown, arguments, holds good, last read landed, read: running
   looks: current of read 1, not loading, being read, no error, dated
   show: can't | leave: 25 | no args: 35 | args A: can't | block: 16 | transaction: +17 | lands A: 6 | fails A: 36 | refresh(): 18 | freshValue(): +18 | loadedValue(): 18

19. shown, arguments, holds nothing, last read failed, read: running
   looks: current none, not loading, being read, error, undated
   show: can't | leave: 26 | no args: 37 | args A: can't | block: 19 | transaction: +19 | lands A: 6 | fails A: 7 | refresh(): 19 | freshValue(): +19 | loadedValue(): 19

20. not shown, no arguments, holds nothing, never read, read: from before
   looks: current none, not loading, not being read, no error, undated
   show: 13 | leave: can't | no args: can't | args A: 10 | block: 20 | transaction: 20 | lands A: 38 | fails A: 22 | refresh(): 20 | freshValue(): 20 | loadedValue(): 20

21. not shown, no arguments, holds good, last read landed, read: none
   looks: current none, not loading, not being read, no error, undated
   show: 14 | leave: can't | no args: can't | args A: 11 | block: 39 | transaction: 38 | lands A: can't | fails A: can't | refresh(): 21 | freshValue(): 21 | loadedValue(): 21

22. not shown, no arguments, holds nothing, last read failed, read: none
   looks: current none, not loading, not being read, no error, undated
   show: 15 | leave: can't | no args: can't | args A: 12 | block: 22 | transaction: 22 | lands A: can't | fails A: can't | refresh(): 22 | freshValue(): 22 | loadedValue(): 22

23. not shown, arguments, holds outdated, last read landed, read: none
   looks: current of read 1, not loading, not being read, no error, dated
   show: +17 | leave: can't | no args: 38 | args A: can't | block: 23 | transaction: 23 | lands A: can't | fails A: can't | refresh(): +32 | freshValue(): +32 | loadedValue(): 23

24. not shown, arguments, holds old, last read landed, read: none
   looks: current of read 1, not loading, not being read, no error, dated
   show: +16 | leave: can't | no args: 39 | args A: can't | block: 24 | transaction: 23 | lands A: can't | fails A: can't | refresh(): +29 | freshValue(): +29 | loadedValue(): 24

25. not shown, arguments, holds good, last read landed, read: running
   looks: current of read 1, not loading, being read, no error, dated
   show: 18 | leave: can't | no args: 40 | args A: can't | block: 29 | transaction: 41 | lands A: 11 | fails A: 42 | refresh(): 25 | freshValue(): +25 | loadedValue(): 25

26. not shown, arguments, holds nothing, last read failed, read: running
   looks: current none, not loading, being read, error, undated
   show: 19 | leave: can't | no args: 43 | args A: can't | block: 26 | transaction: 44 | lands A: 11 | fails A: 12 | refresh(): 26 | freshValue(): +26 | loadedValue(): 26

27. shown, no arguments, holds outdated, last read landed, read: none
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 38 | no args: can't | args A: +17 | block: 27 | transaction: 27 | lands A: can't | fails A: can't | refresh(): 27 | freshValue(): 27 | loadedValue(): 27

28. shown, no arguments, holds old, last read landed, read: none
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 39 | no args: can't | args A: +16 | block: 28 | transaction: 27 | lands A: can't | fails A: can't | refresh(): 28 | freshValue(): 28 | loadedValue(): 28

29. not shown, arguments, holds old, last read landed, read: running
   looks: current of read 1, not loading, being read, no error, dated
   show: 16 | leave: can't | no args: 45 | args A: can't | block: 29 | transaction: 41 | lands A: 11 | fails A: 46 | refresh(): 29 | freshValue(): +29 | loadedValue(): 29

30. shown, no arguments, holds old, last read landed, read: running
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 45 | no args: can't | args A: 16 | block: 30 | transaction: 47 | lands A: 14 | fails A: 48 | refresh(): 30 | freshValue(): 30 | loadedValue(): 30

31. shown, arguments, holds old, last read failed, read: none
   looks: current of read 1, not loading, not being read, error, dated
   show: can't | leave: 46 | no args: 48 | args A: can't | block: +49 | transaction: +50 | lands A: can't | fails A: can't | refresh(): +49 | freshValue(): +49 | loadedValue(): 31

32. not shown, arguments, holds outdated, last read landed, read: running
   looks: current of read 1, not loading, being read, no error, dated
   show: 17 | leave: can't | no args: 51 | args A: can't | block: 32 | transaction: 41 | lands A: 11 | fails A: 52 | refresh(): 32 | freshValue(): +32 | loadedValue(): 32

33. shown, no arguments, holds outdated, last read landed, read: running
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 51 | no args: can't | args A: 17 | block: 33 | transaction: 47 | lands A: 14 | fails A: 53 | refresh(): 33 | freshValue(): 33 | loadedValue(): 33

34. shown, arguments, holds outdated, last read failed, read: none
   looks: current of read 1, not loading, not being read, error, dated
   show: can't | leave: 52 | no args: 53 | args A: can't | block: +50 | transaction: +50 | lands A: can't | fails A: can't | refresh(): +50 | freshValue(): +50 | loadedValue(): 34

35. shown, no arguments, holds good, last read landed, read: running
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 40 | no args: can't | args A: 18 | block: 30 | transaction: 47 | lands A: 14 | fails A: 54 | refresh(): 35 | freshValue(): 35 | loadedValue(): 35

36. shown, arguments, holds good, last read failed, read: none
   looks: current of read 1, not loading, not being read, error, dated
   show: can't | leave: 42 | no args: 54 | args A: can't | block: +49 | transaction: +50 | lands A: can't | fails A: can't | refresh(): +55 | freshValue(): +55 | loadedValue(): 36

37. shown, no arguments, holds nothing, last read failed, read: running
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 43 | no args: can't | args A: 19 | block: 37 | transaction: 56 | lands A: 14 | fails A: 15 | refresh(): 37 | freshValue(): 37 | loadedValue(): 37

38. not shown, no arguments, holds outdated, last read landed, read: none
   looks: current none, not loading, not being read, no error, undated
   show: 27 | leave: can't | no args: can't | args A: 23 | block: 38 | transaction: 38 | lands A: can't | fails A: can't | refresh(): 38 | freshValue(): 38 | loadedValue(): 38

39. not shown, no arguments, holds old, last read landed, read: none
   looks: current none, not loading, not being read, no error, undated
   show: 28 | leave: can't | no args: can't | args A: 24 | block: 39 | transaction: 38 | lands A: can't | fails A: can't | refresh(): 39 | freshValue(): 39 | loadedValue(): 39

40. not shown, no arguments, holds good, last read landed, read: running
   looks: current none, not loading, not being read, no error, undated
   show: 35 | leave: can't | no args: can't | args A: 25 | block: 45 | transaction: 57 | lands A: 21 | fails A: 58 | refresh(): 40 | freshValue(): 40 | loadedValue(): 40

41. not shown, arguments, holds outdated, last read landed, read: from before
   looks: current of read 1, not loading, being read, no error, dated
   show: +17 | leave: can't | no args: 57 | args A: can't | block: 41 | transaction: 41 | lands A: 23 | fails A: 52 | refresh(): +32 | freshValue(): +32 | loadedValue(): 41

42. not shown, arguments, holds good, last read failed, read: none
   looks: current of read 1, not loading, not being read, error, dated
   show: +55 | leave: can't | no args: 58 | args A: can't | block: 46 | transaction: 52 | lands A: can't | fails A: can't | refresh(): +59 | freshValue(): +59 | loadedValue(): 42

43. not shown, no arguments, holds nothing, last read failed, read: running
   looks: current none, not loading, not being read, no error, undated
   show: 37 | leave: can't | no args: can't | args A: 26 | block: 43 | transaction: 60 | lands A: 21 | fails A: 22 | refresh(): 43 | freshValue(): 43 | loadedValue(): 43

44. not shown, arguments, holds nothing, last read failed, read: from before
   looks: current none, not loading, being read, error, undated
   show: +19 | leave: can't | no args: 60 | args A: can't | block: 44 | transaction: 44 | lands A: 23 | fails A: 12 | refresh(): +26 | freshValue(): +26 | loadedValue(): +26

45. not shown, no arguments, holds old, last read landed, read: running
   looks: current none, not loading, not being read, no error, undated
   show: 30 | leave: can't | no args: can't | args A: 29 | block: 45 | transaction: 57 | lands A: 21 | fails A: 61 | refresh(): 45 | freshValue(): 45 | loadedValue(): 45

46. not shown, arguments, holds old, last read failed, read: none
   looks: current of read 1, not loading, not being read, error, dated
   show: +49 | leave: can't | no args: 61 | args A: can't | block: 46 | transaction: 52 | lands A: can't | fails A: can't | refresh(): +62 | freshValue(): +62 | loadedValue(): 46

47. shown, no arguments, holds outdated, last read landed, read: from before
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 57 | no args: can't | args A: +17 | block: 47 | transaction: 47 | lands A: 27 | fails A: 53 | refresh(): 47 | freshValue(): 47 | loadedValue(): 47

48. shown, no arguments, holds old, last read failed, read: none
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 61 | no args: can't | args A: +49 | block: 48 | transaction: 53 | lands A: can't | fails A: can't | refresh(): 48 | freshValue(): 48 | loadedValue(): 48

49. shown, arguments, holds old, last read failed, read: running
   looks: current of read 1, not loading, being read, error, dated
   show: can't | leave: 62 | no args: 63 | args A: can't | block: 49 | transaction: +50 | lands A: 6 | fails A: 31 | refresh(): 49 | freshValue(): +49 | loadedValue(): 49

50. shown, arguments, holds outdated, last read failed, read: running
   looks: current of read 1, not loading, being read, error, dated
   show: can't | leave: 64 | no args: 65 | args A: can't | block: 50 | transaction: +50 | lands A: 6 | fails A: 34 | refresh(): 50 | freshValue(): +50 | loadedValue(): 50

51. not shown, no arguments, holds outdated, last read landed, read: running
   looks: current none, not loading, not being read, no error, undated
   show: 33 | leave: can't | no args: can't | args A: 32 | block: 51 | transaction: 57 | lands A: 21 | fails A: 66 | refresh(): 51 | freshValue(): 51 | loadedValue(): 51

52. not shown, arguments, holds outdated, last read failed, read: none
   looks: current of read 1, not loading, not being read, error, dated
   show: +50 | leave: can't | no args: 66 | args A: can't | block: 52 | transaction: 52 | lands A: can't | fails A: can't | refresh(): +64 | freshValue(): +64 | loadedValue(): 52

53. shown, no arguments, holds outdated, last read failed, read: none
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 66 | no args: can't | args A: +50 | block: 53 | transaction: 53 | lands A: can't | fails A: can't | refresh(): 53 | freshValue(): 53 | loadedValue(): 53

54. shown, no arguments, holds good, last read failed, read: none
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 58 | no args: can't | args A: +55 | block: 48 | transaction: 53 | lands A: can't | fails A: can't | refresh(): 54 | freshValue(): 54 | loadedValue(): 54

55. shown, arguments, holds good, last read failed, read: running
   looks: current of read 1, not loading, being read, error, dated
   show: can't | leave: 59 | no args: 67 | args A: can't | block: 49 | transaction: +50 | lands A: 6 | fails A: 36 | refresh(): 55 | freshValue(): +55 | loadedValue(): 55

56. shown, no arguments, holds nothing, last read failed, read: from before
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 60 | no args: can't | args A: +19 | block: 56 | transaction: 56 | lands A: 27 | fails A: 15 | refresh(): 56 | freshValue(): 56 | loadedValue(): 56

57. not shown, no arguments, holds outdated, last read landed, read: from before
   looks: current none, not loading, not being read, no error, undated
   show: 47 | leave: can't | no args: can't | args A: 41 | block: 57 | transaction: 57 | lands A: 38 | fails A: 66 | refresh(): 57 | freshValue(): 57 | loadedValue(): 57

58. not shown, no arguments, holds good, last read failed, read: none
   looks: current none, not loading, not being read, no error, undated
   show: 54 | leave: can't | no args: can't | args A: 42 | block: 61 | transaction: 66 | lands A: can't | fails A: can't | refresh(): 58 | freshValue(): 58 | loadedValue(): 58

59. not shown, arguments, holds good, last read failed, read: running
   looks: current of read 1, not loading, being read, error, dated
   show: 55 | leave: can't | no args: 68 | args A: can't | block: 62 | transaction: 69 | lands A: 11 | fails A: 42 | refresh(): 59 | freshValue(): +59 | loadedValue(): 59

60. not shown, no arguments, holds nothing, last read failed, read: from before
   looks: current none, not loading, not being read, no error, undated
   show: 56 | leave: can't | no args: can't | args A: 44 | block: 60 | transaction: 60 | lands A: 38 | fails A: 22 | refresh(): 60 | freshValue(): 60 | loadedValue(): 60

61. not shown, no arguments, holds old, last read failed, read: none
   looks: current none, not loading, not being read, no error, undated
   show: 48 | leave: can't | no args: can't | args A: 46 | block: 61 | transaction: 66 | lands A: can't | fails A: can't | refresh(): 61 | freshValue(): 61 | loadedValue(): 61

62. not shown, arguments, holds old, last read failed, read: running
   looks: current of read 1, not loading, being read, error, dated
   show: 49 | leave: can't | no args: 70 | args A: can't | block: 62 | transaction: 69 | lands A: 11 | fails A: 46 | refresh(): 62 | freshValue(): +62 | loadedValue(): 62

63. shown, no arguments, holds old, last read failed, read: running
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 70 | no args: can't | args A: 49 | block: 63 | transaction: 71 | lands A: 14 | fails A: 48 | refresh(): 63 | freshValue(): 63 | loadedValue(): 63

64. not shown, arguments, holds outdated, last read failed, read: running
   looks: current of read 1, not loading, being read, error, dated
   show: 50 | leave: can't | no args: 72 | args A: can't | block: 64 | transaction: 69 | lands A: 11 | fails A: 52 | refresh(): 64 | freshValue(): +64 | loadedValue(): 64

65. shown, no arguments, holds outdated, last read failed, read: running
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 72 | no args: can't | args A: 50 | block: 65 | transaction: 71 | lands A: 14 | fails A: 53 | refresh(): 65 | freshValue(): 65 | loadedValue(): 65

66. not shown, no arguments, holds outdated, last read failed, read: none
   looks: current none, not loading, not being read, no error, undated
   show: 53 | leave: can't | no args: can't | args A: 52 | block: 66 | transaction: 66 | lands A: can't | fails A: can't | refresh(): 66 | freshValue(): 66 | loadedValue(): 66

67. shown, no arguments, holds good, last read failed, read: running
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 68 | no args: can't | args A: 55 | block: 63 | transaction: 71 | lands A: 14 | fails A: 54 | refresh(): 67 | freshValue(): 67 | loadedValue(): 67

68. not shown, no arguments, holds good, last read failed, read: running
   looks: current none, not loading, not being read, no error, undated
   show: 67 | leave: can't | no args: can't | args A: 59 | block: 70 | transaction: 73 | lands A: 21 | fails A: 58 | refresh(): 68 | freshValue(): 68 | loadedValue(): 68

69. not shown, arguments, holds outdated, last read failed, read: from before
   looks: current of read 1, not loading, being read, error, dated
   show: +50 | leave: can't | no args: 73 | args A: can't | block: 69 | transaction: 69 | lands A: 23 | fails A: 52 | refresh(): +64 | freshValue(): +64 | loadedValue(): 69

70. not shown, no arguments, holds old, last read failed, read: running
   looks: current none, not loading, not being read, no error, undated
   show: 63 | leave: can't | no args: can't | args A: 62 | block: 70 | transaction: 73 | lands A: 21 | fails A: 61 | refresh(): 70 | freshValue(): 70 | loadedValue(): 70

71. shown, no arguments, holds outdated, last read failed, read: from before
   looks: current none, not loading, not being read, no error, undated
   show: can't | leave: 73 | no args: can't | args A: +50 | block: 71 | transaction: 71 | lands A: 27 | fails A: 53 | refresh(): 71 | freshValue(): 71 | loadedValue(): 71

72. not shown, no arguments, holds outdated, last read failed, read: running
   looks: current none, not loading, not being read, no error, undated
   show: 65 | leave: can't | no args: can't | args A: 64 | block: 72 | transaction: 73 | lands A: 21 | fails A: 66 | refresh(): 72 | freshValue(): 72 | loadedValue(): 72

73. not shown, no arguments, holds outdated, last read failed, read: from before
   looks: current none, not loading, not being read, no error, undated
   show: 71 | leave: can't | no args: can't | args A: 69 | block: 73 | transaction: 73 | lands A: 38 | fails A: 66 | refresh(): 73 | freshValue(): 73 | loadedValue(): 73
```
