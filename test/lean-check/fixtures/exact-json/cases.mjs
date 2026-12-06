// Valid JSON output lines from the F15 review; each pair is [real, model, differences].

// F2: a long run right before the digit that ends it made each suffix regex retry from every position.
export const quadratic = (n) => [
  [`1${"0".repeat(n)}1`, `1${"0".repeat(n)}1`, 0],
  [`1${"0".repeat(n)}1`, `1${"0".repeat(n)}2`, 1],
  // exponent carry: 1...98 999999999999999 + 1
  [`10e1${"9".repeat(n)}8${"9".repeat(15)}`, `1e1${"9".repeat(n)}9${"0".repeat(15)}`, 0],
  // exponent borrow: 10...01 000000000000000 - 1
  [`10e-1${"0".repeat(n)}1${"0".repeat(15)}`, `1e-1${"0".repeat(n)}0${"9".repeat(15)}`, 0],
  [`10e-1${"0".repeat(n)}1${"0".repeat(15)}`, `1e-1${"0".repeat(n)}1${"0".repeat(15)}`, 1],
];

// F3: valid nesting that JSON.parse reads and a recursive parser overflowed on.
export const deep = (n) => {
  const nested = `${"[".repeat(n)}0${"]".repeat(n)}`;
  return [
    [nested, "{}", 1],
    [`{"k":${nested},"k":0}`, '{"k":0}', 0],
    [nested, nested, 0],
    [nested, `${"[".repeat(n)}1${"]".repeat(n)}`, 1],
  ];
};

// F4: a lone surrogate is a code unit of its own, in a value and in a key.
export const surrogates = [
  ['"\\ud800"', '"\\ufffd"', 1],
  ['{"\\ud800":1}', '{"\\ufffd":1}', 1],
  ['"\\udc00"', '"\\udc00"', 0],
  ['{"\\udbff":"\\ud800"}', '{"\\udbff":"\\ud800"}', 0],
  // the code unit itself in the text, unescaped
  [`"${String.fromCharCode(0xd800)}"`, '"\\ud800"', 0],
  [`{"${String.fromCharCode(0xdc00)}":0}`, `{"${String.fromCharCode(0xd800)}":0}`, 1],
];
