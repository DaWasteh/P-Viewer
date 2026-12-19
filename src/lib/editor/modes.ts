import { StreamLanguage, type StreamParser, type StringStream } from "@codemirror/language";

// Lightweight stream tokenizers for formats that @codemirror/language-data does
// not cover. They only need to be good enough for readable highlighting; every
// unknown construct falls through to plain text.

interface SimpleState {
  inString: string | null;
  inComment: boolean;
}

interface CommentState {
  inComment: boolean;
}

type TokenRule = readonly [RegExp, string | null];

function startSimpleState(): SimpleState {
  return { inString: null, inComment: false };
}

function readString(stream: StringStream, quote: string, allowEscape = true): boolean {
  while (!stream.eol()) {
    const character = stream.next();
    if (allowEscape && character === "\\") {
      stream.next();
      continue;
    }
    if (character === quote) return true;
  }
  return false;
}

function matchRules(stream: StringStream, rules: readonly TokenRule[]): string | null | undefined {
  for (const [pattern, token] of rules) {
    if (stream.match(pattern)) return token;
  }
  return undefined;
}

function continueDelimited(stream: StringStream, state: CommentState, endPattern: RegExp, token: string): string | null {
  if (!state.inComment) return null;
  if (stream.match(endPattern)) state.inComment = false;
  else stream.skipToEnd();
  return token;
}

function startDelimited(stream: StringStream, state: CommentState, open: RegExp, close: RegExp, token: string): string | null {
  if (!stream.match(open)) return null;
  if (!stream.match(close)) state.inComment = true;
  return token;
}

function consumeHashOrBlockComment(stream: StringStream, state: CommentState, linePattern: RegExp): string | null {
  const resumed = continueDelimited(stream, state, /^[\s\S]*?\*\//, "comment");
  if (resumed) return resumed;
  if (stream.eatSpace()) return "";
  if (stream.match(linePattern)) return "comment";
  return startDelimited(stream, state, /^\/\*/, /^[\s\S]*?\*\//, "comment");
}

function consumeTail(stream: StringStream, operatorPattern: RegExp): string | null {
  if (stream.match(operatorPattern)) return "operator";
  if (stream.match(/^[{}()[\]]/)) return "bracket";
  stream.next();
  return null;
}

function continueMultilineString(stream: StringStream, state: SimpleState): string | null {
  const quote = state.inString;
  if (!quote) return null;
  while (!stream.eol()) {
    const character = stream.next();
    if (character === "\\") {
      stream.next();
      continue;
    }
    if (character === quote[0] && (quote.length === 1 || stream.match(quote.slice(1)))) {
      state.inString = null;
      return "string";
    }
  }
  return "string";
}

function continueNixIndentedString(stream: StringStream, state: SimpleState): string | null {
  if (state.inString !== "''") return null;
  // Indented strings end at `''` unless escaped as `'''` or `''$`.
  while (!stream.eol()) {
    if (stream.match(/^'''|^''\$|^''\\/)) continue;
    if (stream.match(/^''/)) {
      state.inString = null;
      return "string";
    }
    stream.next();
  }
  return "string";
}

const batchKeywords = new Set([
  "echo",
  "set",
  "setlocal",
  "endlocal",
  "if",
  "else",
  "not",
  "exist",
  "defined",
  "errorlevel",
  "equ",
  "neq",
  "lss",
  "leq",
  "gtr",
  "geq",
  "goto",
  "call",
  "for",
  "in",
  "do",
  "exit",
  "pause",
  "shift",
  "start",
  "cd",
  "chdir",
  "md",
  "mkdir",
  "rd",
  "rmdir",
  "del",
  "erase",
  "copy",
  "xcopy",
  "move",
  "ren",
  "rename",
  "type",
  "dir",
  "cls",
  "title",
  "color",
  "prompt",
  "pushd",
  "popd",
  "choice",
  "timeout",
  "find",
  "findstr",
  "sort",
  "more",
  "assoc",
  "ftype",
  "ver",
  "vol",
  "path",
  "attrib",
  "tasklist",
  "taskkill",
  "net",
  "reg",
  "sc",
  "wmic",
  "powershell",
  "cmd",
  "on",
  "off",
  "nul",
  "con",
]);

const batchRules: readonly TokenRule[] = [
  [/^%~?[\w*]+%?/, "variableName"],
  [/^![\w]+!/, "variableName"],
  [/^%%?~?[A-Za-z]/, "variableName"],
  [/^"(?:[^"\n])*"?/, "string"],
  [/^[&|<>]+/, "operator"],
  [/^@/, "keyword"],
  [/^\d+/, "number"],
  [/^\/[A-Za-z?]+/, "attributeName"],
];

const batchParser: StreamParser<SimpleState> = {
  name: "batch",
  startState: startSimpleState,
  token(stream) {
    if (stream.sol()) {
      if (stream.match(/^\s*(?:@?rem\b|::).*$/i)) return "comment";
      if (stream.match(/^\s*:[A-Za-z_][\w-]*/)) return "labelName";
    }
    if (stream.eatSpace()) return null;
    const matched = matchRules(stream, batchRules);
    if (matched !== undefined) return matched;
    if (stream.match(/^[A-Za-z_][\w.-]*/)) {
      return batchKeywords.has(stream.current().toLowerCase()) ? "keyword" : null;
    }
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "REM" } },
};

const makefileSolRules: readonly TokenRule[] = [
  [/^#.*$/, "comment"],
  [/^\t/, null],
  [/^(?:\.PHONY|\.SUFFIXES|\.DEFAULT|\.PRECIOUS|\.INTERMEDIATE|\.SECONDARY|\.DELETE_ON_ERROR|\.IGNORE|\.SILENT|\.EXPORT_ALL_VARIABLES|\.NOTPARALLEL|\.ONESHELL|\.POSIX)\b/, "keyword"],
  [/^(?:include|-include|sinclude|ifeq|ifneq|ifdef|ifndef|else|endif|define|endef|export|unexport|override|vpath)\b/, "keyword"],
  [/^[^\s:=#][^:=#]*(?=:(?!=))/, "className"],
];

const makefileRules: readonly TokenRule[] = [
  [/^#.*$/, "comment"],
  [/^\$\([^)]*\)|^\$\{[^}]*\}|^\$[@<^*?%+|]/, "variableName"],
  [/^(?::=|\?=|\+=|!=|::=|=)/, "operator"],
  [/^"(?:[^"\\]|\\.)*"?|^'(?:[^'\\]|\\.)*'?/, "string"],
  [/^@|^-(?=\S)/, "operator"],
];

const makefileParser: StreamParser<SimpleState> = {
  name: "makefile",
  startState: startSimpleState,
  token(stream) {
    if (stream.sol()) {
      const solMatched = matchRules(stream, makefileSolRules);
      if (solMatched !== undefined) return solMatched;
    }
    if (stream.eatSpace()) return null;
    const matched = matchRules(stream, makefileRules);
    if (matched !== undefined) return matched;
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "#" } },
};

const graphqlKeywords = new Set([
  "query",
  "mutation",
  "subscription",
  "fragment",
  "on",
  "type",
  "interface",
  "union",
  "enum",
  "input",
  "scalar",
  "schema",
  "extend",
  "directive",
  "implements",
  "repeatable",
  "true",
  "false",
  "null",
]);

const graphqlRules: readonly TokenRule[] = [
  [/^#.*$/, "comment"],
  [/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, "number"],
  [/^\$[A-Za-z_]\w*/, "variableName"],
  [/^@[A-Za-z_]\w*/, "annotation"],
];

const graphqlParser: StreamParser<SimpleState> = {
  name: "graphql",
  startState: startSimpleState,
  token(stream, state) {
    const docResumed = continueDelimited(stream, state, /^[\s\S]*?"""/, "docString");
    if (docResumed) return docResumed;
    if (stream.eatSpace()) return null;
    const docStarted = startDelimited(stream, state, /^"""/, /^[\s\S]*?"""/, "docString");
    if (docStarted) return docStarted;
    if (stream.match(/^"/)) { readString(stream, '"'); return "string"; }
    const matched = matchRules(stream, graphqlRules);
    if (matched !== undefined) return matched;
    if (stream.match(/^[A-Za-z_]\w*/)) {
      const word = stream.current();
      if (graphqlKeywords.has(word)) return "keyword";
      if (/^[A-Z]/.test(word)) return "typeName";
      return stream.match(/^\s*:/, false) ? "propertyName" : null;
    }
    return consumeTail(stream, /^\.\.\.|^[!=:|&]/);
  },
  languageData: { commentTokens: { line: "#" } },
};

const elixirKeywords = new Set([
  "def",
  "defp",
  "defmodule",
  "defmacro",
  "defmacrop",
  "defstruct",
  "defprotocol",
  "defimpl",
  "defexception",
  "defdelegate",
  "defguard",
  "defguardp",
  "defoverridable",
  "do",
  "end",
  "fn",
  "if",
  "else",
  "unless",
  "case",
  "cond",
  "when",
  "with",
  "for",
  "receive",
  "after",
  "try",
  "catch",
  "rescue",
  "raise",
  "throw",
  "reraise",
  "import",
  "require",
  "alias",
  "use",
  "quote",
  "unquote",
  "unquote_splicing",
  "and",
  "or",
  "not",
  "in",
  "true",
  "false",
  "nil",
  "super",
  "__MODULE__",
  "__DIR__",
  "__ENV__",
  "__CALLER__",
]);

const elixirRules: readonly TokenRule[] = [
  [/^#.*$/, "comment"],
  [/^@[a-z_]\w*/, "meta"],
  [/^~[a-zA-Z](?:\/(?:[^\/\\]|\\.)*\/|\|(?:[^|\\]|\\.)*\||"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^)\\]|\\.)*\)|\[(?:[^\]\\]|\\.)*\]|\{(?:[^}\\]|\\.)*\}|<(?:[^>\\]|\\.)*>)[a-zA-Z]*/, "special(string)"],
  [/^:(?:"(?:[^"\\]|\\.)*"|[a-zA-Z_]\w*[?!]?|[+\-*\/<>=!&|^~@]+)/, "atom"],
  [/^\?(?:\\.|.)/, "character"],
  [/^0[xX][0-9a-fA-F_]+|^0[bB][01_]+|^0[oO][0-7_]+|^\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?/, "number"],
  [/^[A-Z][\w.]*/, "typeName"],
];

function matchElixirString(stream: StringStream, state: SimpleState): string | null {
  if (stream.match(/^"""|^'''/)) { state.inString = stream.current(); return "string"; }
  if (stream.match(/^~[a-zA-Z]"""/)) { state.inString = '"""'; return "string"; }
  if (stream.match(/^"/)) { if (!readString(stream, '"')) state.inString = '"'; return "string"; }
  if (stream.match(/^'/)) { readString(stream, "'"); return "string"; }
  return null;
}

const elixirParser: StreamParser<SimpleState> = {
  name: "elixir",
  startState: startSimpleState,
  token(stream, state) {
    const resumed = continueMultilineString(stream, state);
    if (resumed) return resumed;
    if (stream.eatSpace()) return null;
    const str = matchElixirString(stream, state);
    if (str) return str;
    const matched = matchRules(stream, elixirRules);
    if (matched !== undefined) return matched;
    if (stream.match(/^[a-z_]\w*[?!]?/)) {
      const word = stream.current();
      if (elixirKeywords.has(word)) return "keyword";
      if (stream.match(/^:(?!:)/, false)) return "atom";
      return stream.peek() === "(" ? "function(variableName)" : null;
    }
    return consumeTail(stream, /^(?:\|>|->|<-|=>|<>|\+\+|--|\.\.|::|==|!=|===|!==|<=|>=|&&|\|\||\\\\|<<|>>|[+\-*\/=<>!&|^~%.])/);
  },
  languageData: { commentTokens: { line: "#" } },
};

const bibtexParser: StreamParser<SimpleState> = {
  name: "bibtex",
  startState: startSimpleState,
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match(/^%.*$/)) return "comment";
    if (stream.match(/^@[A-Za-z]+/)) return "keyword";
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return "string";
    if (stream.match(/^\d+/)) return "number";
    if (stream.match(/^[A-Za-z_][\w:.-]*(?=\s*=)/)) return "propertyName";
    if (stream.match(/^[A-Za-z_][\w:./-]*(?=\s*,)/)) return "labelName";
    if (stream.match(/^[=#,]/)) return "operator";
    if (stream.match(/^[{}()]/)) return "bracket";
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "%" } },
};

const ignoreParser: StreamParser<SimpleState> = {
  name: "ignore",
  startState: startSimpleState,
  token(stream) {
    if (stream.sol() && stream.match(/^\s*#.*$/)) return "comment";
    if (stream.sol() && stream.match(/^!/)) return "operator";
    if (stream.match(/^[*?]+|^\[[^\]]*\]/)) return "special(string)";
    if (stream.match(/^\//)) return "punctuation";
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "#" } },
};

const csvParser: StreamParser<{ column: number }> = {
  name: "csv",
  startState: () => ({ column: 0 }),
  token(stream, state) {
    if (stream.sol()) state.column = 0;
    if (stream.match(/^"(?:[^"]|"")*"?/)) return state.column % 2 === 0 ? "string" : "special(string)";
    if (stream.match(/^[,;\t|]/)) {
      state.column += 1;
      return "punctuation";
    }
    if (stream.match(/^-?\d+(?:[.,]\d+)?(?:[eE][+-]?\d+)?(?=[,;\t|]|$)/)) return "number";
    stream.match(/^[^,;\t|"]+/) || stream.next();
    return state.column % 2 === 0 ? null : "meta";
  },
};

interface HclState {
  inComment: boolean;
  heredoc: string | null;
}

const hclKeywords = new Set([
  "resource",
  "data",
  "variable",
  "output",
  "module",
  "provider",
  "terraform",
  "locals",
  "backend",
  "provisioner",
  "connection",
  "dynamic",
  "moved",
  "import",
  "check",
  "removed",
  "lifecycle",
  "required_providers",
  "job",
  "group",
  "task",
  "service",
  "policy",
  "path",
  "listener",
  "storage",
  "for",
  "in",
  "if",
  "else",
  "endif",
  "endfor",
]);

function classifyWord(stream: StringStream, word: string, keywords: ReadonlySet<string>, allowCalls: boolean): string {
  if (word === "true" || word === "false" || word === "null") return "atom";
  if (keywords.has(word) && !allowCalls) return "keyword";
  if (stream.match(/^\s*=(?!=)/, false)) return "propertyName";
  if (allowCalls && stream.match(/^\s*\(/, false)) return "function(variableName)";
  return keywords.has(word) ? "keyword" : "variableName";
}

// HashiCorp Configuration Language (Terraform, Packer, Nomad, Vault, Consul).
const hclParser: StreamParser<HclState> = {
  name: "hcl",
  startState: () => ({ inComment: false, heredoc: null }),
  token(stream, state) {
    if (state.heredoc !== null) {
      if (stream.sol() && stream.string.trim() === state.heredoc) {
        stream.skipToEnd();
        state.heredoc = null;
      } else {
        stream.skipToEnd();
      }
      return "string";
    }
    const comment = consumeHashOrBlockComment(stream, state, /^(?:#|\/\/).*$/);
    if (comment !== null) return comment || null;
    const heredoc = stream.match(/^<<-?([A-Za-z_][\w-]*)/) as RegExpMatchArray | null;
    if (heredoc) { state.heredoc = heredoc[1]; return "string"; }
    if (stream.match(/^"/)) { readString(stream, '"'); return "string"; }
    if (stream.match(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/)) return "number";
    if (stream.match(/^[A-Za-z_][\w-]*/)) return classifyWord(stream, stream.current(), hclKeywords, true);
    return consumeTail(stream, /^(?:==|!=|<=|>=|&&|\|\||=>|\.\.\.|[+\-*\/%<>!?:=.])/);
  },
  languageData: { commentTokens: { line: "#", block: { open: "/*", close: "*/" } } },
};

const nixKeywords = new Set([
  "let",
  "in",
  "with",
  "rec",
  "inherit",
  "if",
  "then",
  "else",
  "assert",
  "import",
  "or",
]);

const nixParser: StreamParser<SimpleState> = {
  name: "nix",
  startState: startSimpleState,
  token(stream, state) {
    const indented = continueNixIndentedString(stream, state);
    if (indented) return indented;
    if (state.inString === '"') {
      if (readString(stream, '"')) state.inString = null;
      return "string";
    }
    const comment = consumeHashOrBlockComment(stream, state, /^#.*$/);
    if (comment !== null) return comment || null;
    if (stream.match(/^''/)) { state.inString = "''"; return "string"; }
    if (stream.match(/^"/)) { if (!readString(stream, '"')) state.inString = '"'; return "string"; }
    if (stream.match(/^(?:~?\/|\.\.?\/)[\w.+\-\/]*|^<[\w.+\-\/]+>/)) return "special(string)";
    if (stream.match(/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/)) return "number";
    if (stream.match(/^[A-Za-z_][\w'-]*/)) return classifyWord(stream, stream.current(), nixKeywords, false);
    return consumeTail(stream, /^(?:\+\+|\/\/|->|==|!=|<=|>=|&&|\|\||[+\-*\/<>!?=@:.])/);
  },
  languageData: { commentTokens: { line: "#", block: { open: "/*", close: "*/" } } },
};

const vimKeywords = new Set([
  "set",
  "setlocal",
  "setglobal",
  "let",
  "unlet",
  "const",
  "map",
  "nmap",
  "imap",
  "vmap",
  "xmap",
  "omap",
  "cmap",
  "tmap",
  "noremap",
  "nnoremap",
  "inoremap",
  "vnoremap",
  "xnoremap",
  "onoremap",
  "cnoremap",
  "tnoremap",
  "unmap",
  "nunmap",
  "iunmap",
  "vunmap",
  "autocmd",
  "au",
  "augroup",
  "function",
  "function!",
  "endfunction",
  "endf",
  "return",
  "call",
  "if",
  "elseif",
  "else",
  "endif",
  "for",
  "endfor",
  "while",
  "endwhile",
  "try",
  "catch",
  "finally",
  "endtry",
  "execute",
  "exe",
  "syntax",
  "syn",
  "highlight",
  "hi",
  "colorscheme",
  "filetype",
  "source",
  "runtime",
  "finish",
  "silent",
  "command",
  "normal",
  "echo",
  "echom",
  "echomsg",
  "echoerr",
  "plug",
  "packadd",
  "abbrev",
  "iabbrev",
  "cabbrev",
  "nohlsearch",
  "lua",
  "python3",
  "scriptencoding",
  "vim9script",
  "def",
  "enddef",
  "var",
  "in",
]);

const vimRules: readonly TokenRule[] = [
  [/^'(?:[^']|'')*'/, "string"],
  [/^<[A-Za-z][\w-]*>/, "special(string)"],
  [/^[gsvlbwta]:[A-Za-z_]\w*|^&[A-Za-z_]\w*|^\$[A-Za-z_]\w*/, "variableName"],
  [/^-?\d+(?:\.\d+)?/, "number"],
];

const vimParser: StreamParser<SimpleState> = {
  name: "vim",
  startState: startSimpleState,
  token(stream) {
    if (stream.sol() && stream.match(/^\s*".*$/)) return "comment";
    if (stream.eatSpace()) return null;
    if (stream.match(/^"/)) { readString(stream, '"'); return "string"; }
    const matched = matchRules(stream, vimRules);
    if (matched !== undefined) return matched;
    if (stream.match(/^[A-Za-z_][\w#]*!?/)) {
      const word = stream.current();
      if (vimKeywords.has(word)) return "keyword";
      return stream.match(/^\s*\(/, false) ? "function(variableName)" : null;
    }
    return consumeTail(stream, /^(?:==|!=|=~|!~|>=|<=|\.\.|[+\-*\/%<>=.!?:|])/);
  },
  languageData: { commentTokens: { line: '"' } },
};

const cache = new Map<string, StreamLanguage<unknown>>();

const CUSTOM_LANGUAGE_IDS = ["batch", "makefile", "graphql", "elixir", "bibtex", "ignore", "csv", "hcl", "nix", "vim"] as const;
export type CustomLanguageId = (typeof CUSTOM_LANGUAGE_IDS)[number];

const parsers: Record<CustomLanguageId, StreamParser<any>> = {
  batch: batchParser,
  makefile: makefileParser,
  graphql: graphqlParser,
  elixir: elixirParser,
  bibtex: bibtexParser,
  ignore: ignoreParser,
  csv: csvParser,
  hcl: hclParser,
  nix: nixParser,
  vim: vimParser,
};

export function customLanguage(id: CustomLanguageId): StreamLanguage<unknown> {
  let language = cache.get(id);
  if (!language) {
    language = StreamLanguage.define(parsers[id]);
    cache.set(id, language);
  }
  return language;
}
