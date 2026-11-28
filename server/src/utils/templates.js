const TEMPLATES = {
  javascript: `// Welcome to CodeTogether (JavaScript)\nfunction greet(name) {\n  return \`Hello, \${name}!\`;\n}\n\nconsole.log(greet('CodeTogether'));\n`,
  python: `# Welcome to CodeTogether (Python 3)\ndef greet(name: str) -> str:\n    return f"Hello, {name}!"\n\nif __name__ == "__main__":\n    print(greet("CodeTogether"))\n`,
  typescript: `// Welcome to CodeTogether (TypeScript)\nfunction greet(name: string): string {\n  return \`Hello, \${name}!\`;\n}\n\nconsole.log(greet('CodeTogether'));\n`,
  c: `// Welcome to CodeTogether (C)\n#include <stdio.h>\n\nint main(void) {\n    printf("Hello, CodeTogether!\\n");\n    return 0;\n}\n`,
  cpp: `// Welcome to CodeTogether (C++)\n#include <iostream>\n\nint main() {\n    std::cout << "Hello, CodeTogether!" << std::endl;\n    return 0;\n}\n`,
  java: `// Welcome to CodeTogether (Java)\npublic class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello, CodeTogether!");\n    }\n}\n`,
  go: `// Welcome to CodeTogether (Go)\npackage main\n\nimport "fmt"\n\nfunc main() {\n    fmt.Println("Hello, CodeTogether!")\n}\n`,
  rust: `// Welcome to CodeTogether (Rust)\nfn main() {\n    println!("Hello, CodeTogether!");\n}\n`,
  html: `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <title>CodeTogether</title>\n</head>\n<body>\n  <h1>Hello, CodeTogether!</h1>\n</body>\n</html>\n`,
  css: `/* Welcome to CodeTogether (CSS) */\n:root {\n  --accent: #4f6bf6;\n}\n\nbody {\n  font-family: system-ui, sans-serif;\n  color: var(--accent);\n}\n`,
  json: `{\n  "project": "CodeTogether",\n  "collaborative": true,\n  "version": "1.0.0"\n}\n`,
  markdown: `# CodeTogether Workspace\n\nCollaborate on notes, algorithms, and code in real time.\n`,
  sql: `-- Welcome to CodeTogether (SQL)\nSELECT 'Hello, CodeTogether!' AS greeting;\n`,
};

export function getStarterTemplate(language = 'javascript') {
  const key = String(language || 'javascript').toLowerCase().trim();
  return TEMPLATES[key] || TEMPLATES.javascript;
}
