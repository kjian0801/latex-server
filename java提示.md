### 安全过滤层
```
public class LatexSanitizer {
    private static final Pattern SAFE_LATEX = Pattern.compile("^[a-zA-Z0-9\\\\{}_^+\\-*/=()\\[\\].,!@#$%^&?<>| ]+$");
    private static final List<String> BLACKLIST = List.of("\\input", "\\include", "\\write18");

    public static String sanitize(String latex) {
        if (!SAFE_LATEX.matcher(latex).matches()) {
            throw new IllegalArgumentException("非法字符");
        }
        for (String cmd : BLACKLIST) {
            if (latex.contains(cmd)) {
                throw new IllegalArgumentException("禁用命令: " + cmd);
            }
        }
        return latex;
    }
}
```

### latex 编译服务
```
@Service
public class LatexCompiler {
    
    @Value("${latex.workdir:/tmp/latex}")
    private String workDir;

    public File compileToSvg(String latex) throws IOException, InterruptedException {
        String hash = DigestUtils.md5Hex(latex);
        Path dir = Paths.get(workDir, hash);
        Files.createDirectories(dir);

        // 生成 .tex 文件
        String texContent = String.format("""
            \\documentclass[12pt]{article}
            \\usepackage{amsmath}
            \\pagestyle{empty}
            \\begin{document}
            \\[%s\\]
            \\end{document}
        """, latex);
        Files.writeString(dir.resolve("formula.tex"), texContent);

        // 执行编译
        ProcessBuilder pb = new ProcessBuilder(
            "pdflatex", "-interaction=nonstopmode", "formula.tex"
        ).directory(dir.toFile());
        
        Process process = pb.start();
        int exitCode = process.waitFor();
        if (exitCode != 0) {
            throw new RuntimeException("编译失败: " + 
                IOUtils.toString(process.getErrorStream(), StandardCharsets.UTF_8));
        }

        // 转换为 SVG
        Process svgProcess = new ProcessBuilder(
            "dvisvgm", "--no-fonts", "formula.dvi", "-o", "output.svg"
        ).directory(dir.toFile()).start();
        
        svgProcess.waitFor();
        return dir.resolve("output.svg").toFile();
    }
}
```

### 缓存配置
```
@Configuration
public class CacheConfig {
    
    @Bean
    public Cache<String, byte[]> latexCache() {
        return Caffeine.newBuilder()
            .maximumSize(10_000)
            .expireAfterWrite(1, TimeUnit.HOURS)
            .build();
    }
}
```

### REST控制器
```
@RestController
public class LatexController {

    @Autowired
    private LatexCompiler compiler;
    
    @Autowired
    private Cache<String, byte[]> cache;

    @GetMapping("/svg")
    public ResponseEntity<byte[]> renderLatex(@RequestParam String formula) {
        try {
            String sanitized = LatexSanitizer.sanitize(formula);
            String key = DigestUtils.md5Hex(sanitized);

            return cache.get(key, k -> {
                File svgFile = compiler.compileToSvg(sanitized);
                return Files.readAllBytes(svgFile.toPath());
            });
            
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(e.getMessage().getBytes());
        }
    }
}
```