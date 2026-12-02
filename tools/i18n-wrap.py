"""日本語の文字列リテラルを $t() で包む一括変換(多言語化の初回作業用)。

  '日本語'            -> $t('日本語')
  `件数 ${n} 件`      -> $t('件数 {0} 件', [n])
コメント内の日本語はそのまま。すでに $t( の第 1 引数になっているものは変換しない。
使い方: python tools/i18n-wrap.py <import元の相対パス> <file.js> [...]
"""
import re
import sys

JP = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uff00-\uffef]")


class Scanner:
    def __init__(self, src):
        self.s = src
        self.count = 0

    def convert(self, i, end_char=None):
        """i から変換する。end_char('}')に対応する閉じで止まる。戻り値: (変換後, 次の位置)"""
        s, out, n = self.s, [], len(self.s)
        depth = 0
        while i < n:
            c = s[i]
            if end_char and c == end_char and depth == 0:
                return "".join(out), i
            if c == "/" and s.startswith("//", i):
                j = s.find("\n", i)
                j = n if j < 0 else j
                out.append(s[i:j]); i = j; continue
            if c == "/" and s.startswith("/*", i):
                j = s.find("*/", i) + 2
                out.append(s[i:j]); i = j; continue
            if c == "/" and self._regex_start(out):
                j = i + 1
                in_cls = False
                while j < n:
                    if s[j] == "\\": j += 2; continue
                    if s[j] == "[": in_cls = True
                    elif s[j] == "]": in_cls = False
                    elif s[j] == "/" and not in_cls: break
                    elif s[j] == "\n": j = None; break
                    j += 1
                if j is not None:
                    out.append(s[i:j + 1]); i = j + 1; continue
            if c in "'\"":
                j = i + 1
                while s[j] != c:
                    j += 2 if s[j] == "\\" else 1
                lit = s[i:j + 1]
                if JP.search(lit) and not self._after_t(out):
                    out.append(f"$t({lit})"); self.count += 1
                else:
                    out.append(lit)
                i = j + 1; continue
            if c == "`":
                text, i = self._template(i)
                out.append(text); continue
            if end_char:
                if c == "{": depth += 1
                elif c == "}": depth -= 1
            out.append(c); i += 1
        return "".join(out), i

    @staticmethod
    def _tail(out, k=24):
        return "".join(out[-12:])[-k:]

    def _after_t(self, out):
        return re.search(r"\$t\(\s*$", self._tail(out)) is not None

    def _regex_start(self, out):
        tail = self._tail(out).rstrip()
        return tail == "" or tail[-1] in "(,=:[!&|?{};" or tail.endswith("return")

    def _template(self, i):
        s = self.s
        parts, exprs, buf = [], [], []
        j = i + 1
        while s[j] != "`":
            if s[j] == "\\":
                buf.append(s[j:j + 2]); j += 2; continue
            if s[j] == "$" and s[j + 1] == "{":
                parts.append("".join(buf)); buf = []
                expr, j = self.convert(j + 2, "}")
                exprs.append(expr); j += 1; continue
            buf.append(s[j]); j += 1
        parts.append("".join(buf))
        j += 1
        own = "".join(parts)
        if not JP.search(own):
            text = "`" + "".join(p + ("${" + exprs[k] + "}" if k < len(exprs) else "") for k, p in enumerate(parts)) + "`"
            return text, j
        fmt = "".join(p + (f"{{{k}}}" if k < len(exprs) else "") for k, p in enumerate(parts))
        fmt = fmt.replace("\\`", "`").replace("'", "\\'").replace("\n", "\\n")
        self.count += 1
        if not exprs:
            return f"$t('{fmt}')", j
        return f"$t('{fmt}', [{', '.join(e.strip() for e in exprs)}])", j


def main():
    import_from = sys.argv[1]
    for path in sys.argv[2:]:
        src = open(path, encoding="utf-8").read()
        sc = Scanner(src)
        out, _ = sc.convert(0)
        if sc.count and not re.search(r"import \{[^}]*\bt\b[^}]*\} from '[^']*i18n\.js'", out):
            line = f"import {{ $t }} from '{import_from}';\n"
            m = list(re.finditer(r"^import .*?;\n", out, re.M))
            pos = m[-1].end() if m else (re.search(r"^(?!//)", out, re.M).start())
            out = out[:pos] + line + out[pos:]
        open(path, "w", encoding="utf-8", newline="").write(out)
        print(f"{path}: {sc.count} strings")


main()
