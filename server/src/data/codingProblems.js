// Coding problems. Hidden tests stay server-side: API serializers below only
// ever expose sampleTests. User code must define function solution(...).
const problems = [
  { id: 'two-sum', title: 'Two Sum', difficulty: 'Easy', topic: 'Arrays',
    description: 'Given an array of numbers nums and a target, return the indices of the two numbers that add up to target. Exactly one solution exists; do not use the same element twice. Return indices in ascending order.',
    examples: [{ input: 'nums=[2,7,11,15], target=9', output: '[0,1]' }],
    starterCode: 'function solution(nums, target) {\n  // return [i, j]\n}',
    sampleTests: [{ input: [[2, 7, 11, 15], 9], expected: [0, 1] }, { input: [[3, 2, 4], 6], expected: [1, 2] }],
    hiddenTests: [{ input: [[3, 3], 6], expected: [0, 1] }, { input: [[-1, -2, -3, -4, -5], -8], expected: [2, 4] }, { input: [[0, 4, 3, 0], 0], expected: [0, 3] }] },
  { id: 'valid-palindrome', title: 'Valid Palindrome', difficulty: 'Easy', topic: 'Strings',
    description: 'Return true if the string is a palindrome considering only alphanumeric characters and ignoring case.',
    examples: [{ input: 's="A man, a plan, a canal: Panama"', output: 'true' }],
    starterCode: 'function solution(s) {\n  // return true or false\n}',
    sampleTests: [{ input: ['A man, a plan, a canal: Panama'], expected: true }, { input: ['race a car'], expected: false }],
    hiddenTests: [{ input: [''], expected: true }, { input: ['0P'], expected: false }, { input: ['Was it a car or a cat I saw?'], expected: true }] },
  { id: 'max-subarray', title: 'Maximum Subarray', difficulty: 'Medium', topic: 'Dynamic Programming',
    description: 'Given an integer array nums, return the largest sum of any contiguous subarray (at least one element).',
    examples: [{ input: 'nums=[-2,1,-3,4,-1,2,1,-5,4]', output: '6' }],
    starterCode: 'function solution(nums) {\n  // Kadane\'s algorithm\n}',
    sampleTests: [{ input: [[-2, 1, -3, 4, -1, 2, 1, -5, 4]], expected: 6 }, { input: [[1]], expected: 1 }],
    hiddenTests: [{ input: [[5, 4, -1, 7, 8]], expected: 23 }, { input: [[-3, -2, -1]], expected: -1 }, { input: [[-2, -1]], expected: -1 }] },
  { id: 'binary-search', title: 'Binary Search', difficulty: 'Easy', topic: 'Searching',
    description: 'Given a sorted array nums and a target, return the index of target, or -1 if it is not present. Aim for O(log n).',
    examples: [{ input: 'nums=[-1,0,3,5,9,12], target=9', output: '4' }],
    starterCode: 'function solution(nums, target) {\n  // return index or -1\n}',
    sampleTests: [{ input: [[-1, 0, 3, 5, 9, 12], 9], expected: 4 }, { input: [[-1, 0, 3, 5, 9, 12], 2], expected: -1 }],
    hiddenTests: [{ input: [[5], 5], expected: 0 }, { input: [[], 1], expected: -1 }, { input: [[1, 2, 3, 4, 5, 6, 7, 8], 8], expected: 7 }] },
  { id: 'fibonacci', title: 'Fibonacci Number', difficulty: 'Easy', topic: 'Dynamic Programming',
    description: 'Return the n-th Fibonacci number where fib(0)=0 and fib(1)=1. Handle n up to 50 efficiently.',
    examples: [{ input: 'n=6', output: '8' }],
    starterCode: 'function solution(n) {\n  // return fib(n)\n}',
    sampleTests: [{ input: [0], expected: 0 }, { input: [6], expected: 8 }],
    hiddenTests: [{ input: [1], expected: 1 }, { input: [10], expected: 55 }, { input: [50], expected: 12586269025 }] },
  { id: 'move-zeroes', title: 'Move Zeroes', difficulty: 'Easy', topic: 'Arrays',
    description: 'Given an array nums, move all 0s to the end while keeping the relative order of non-zero elements. Return the resulting array.',
    examples: [{ input: 'nums=[0,1,0,3,12]', output: '[1,3,12,0,0]' }],
    starterCode: 'function solution(nums) {\n  // return the rearranged array\n}',
    sampleTests: [{ input: [[0, 1, 0, 3, 12]], expected: [1, 3, 12, 0, 0] }, { input: [[0]], expected: [0] }],
    hiddenTests: [{ input: [[1, 2, 3]], expected: [1, 2, 3] }, { input: [[0, 0, 1]], expected: [1, 0, 0] }, { input: [[]], expected: [] }] },
  { id: 'merge-intervals', title: 'Merge Intervals', difficulty: 'Medium', topic: 'Sorting',
    description: 'Given an array of intervals [start,end], merge all overlapping intervals and return them sorted by start.',
    examples: [{ input: 'intervals=[[1,3],[2,6],[8,10]]', output: '[[1,6],[8,10]]' }],
    starterCode: 'function solution(intervals) {\n  // return merged intervals\n}',
    sampleTests: [{ input: [[[1, 3], [2, 6], [8, 10], [15, 18]]], expected: [[1, 6], [8, 10], [15, 18]] }, { input: [[[1, 4], [4, 5]]], expected: [[1, 5]] }],
    hiddenTests: [{ input: [[]], expected: [] }, { input: [[[5, 7]]], expected: [[5, 7]] }, { input: [[[1, 4], [0, 4]]], expected: [[0, 4]] }] },
  { id: 'group-anagrams-count', title: 'Count Anagram Groups', difficulty: 'Medium', topic: 'Hash Map',
    description: 'Given an array of strings, return the number of anagram groups. E.g. ["eat","tea","tan","ate","nat","bat"] has 3 groups.',
    examples: [{ input: 'strs=["eat","tea","tan","ate","nat","bat"]', output: '3' }],
    starterCode: 'function solution(strs) {\n  // return number of groups\n}',
    sampleTests: [{ input: [['eat', 'tea', 'tan', 'ate', 'nat', 'bat']], expected: 3 }, { input: [['']], expected: 1 }],
    hiddenTests: [{ input: [['a']], expected: 1 }, { input: [['ab', 'ba', 'abc', 'cba', 'x']], expected: 3 }, { input: [[]], expected: 0 }] },
];

function publicProblem(p, { detail = false } = {}) {
  const base = { id: p.id, title: p.title, difficulty: p.difficulty, topic: p.topic, description: p.description, examples: p.examples, starterCode: p.starterCode };
  if (detail) base.sampleTests = p.sampleTests;
  return base;
}

module.exports = { problems, publicProblem };
