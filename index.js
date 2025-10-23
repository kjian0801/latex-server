const express = require('express');
const { execFile } = require('child_process');
const { promisify } = require('util');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const rimraf = require('rimraf');
const { v4: uuidv4 } = require('uuid');

const app = express();
const port = 3000;
const execPromise = promisify(execFile);

// 配置参数
const CACHE_DIR = path.join(__dirname, 'cache');
const TMP_DIR = path.join(__dirname, 'tmp');
const TIMEOUT = 5000; // 5秒超时

// 安全过滤正则
const SAFE_LATEX_REGEX = /^[a-zA-Z0-9\\{}_^+\-*/=()\[\].,!@#$%^&?<>| ]+$/;
const BLACKLIST = ['\\input', '\\include', '\\write18', '\\def', '\\loop'];

// 初始化目录
[ CACHE_DIR, TMP_DIR ].forEach(dir => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// 安全过滤函数
const sanitizeLatex = (latex) => {
  if (!SAFE_LATEX_REGEX.test(latex)) return null;
  return BLACKLIST.some(cmd => latex.includes(cmd)) ? null : latex;
};

// LaTeX 渲染管道
const renderLatex = async (latex) => {
  const hash = crypto.createHash('md5').update(latex).digest('hex');
  const svgPath = path.join(CACHE_DIR, `${hash}.svg`);
  
  // 检查缓存
  if (fs.existsSync(svgPath)) {
    return fs.createReadStream(svgPath);
  }

  // 创建临时工作目录
  const workDir = path.join(TMP_DIR, uuidv4());
  fs.mkdirSync(workDir);

  try {
    // 生成 TeX 文件
    const texContent = `
      \\documentclass[12pt]{article}
      \\usepackage{amsmath}
      \\usepackage{amsfonts}
      \\usepackage{amssymb}
      \\pagestyle{empty}
      \\begin{document}
      \\[ ${latex} \\]
      \\end{document}
      `;
    const texPath = path.join(workDir, `formula.tex`);
    fs.writeFileSync(texPath, texContent);

    // 执行编译流程
    await execPromise('pdflatex', [
			'-output-format=dvi',
      '-interaction=nonstopmode',
      '-output-directory', workDir,
      texPath
    ], { timeout: TIMEOUT });

    // // PDF 转 SVG
    // await execPromise('pdf2svg', [
    //   path.join(workDir, 'formula.pdf'),
    //   svgPath
    // ], { timeout: TIMEOUT });
		await execPromise('dvisvgm', [
			'--no-fonts',
			path.join(workDir, 'formula.dvi'),
			'-o', svgPath
		], { timeout: TIMEOUT });

    return fs.createReadStream(svgPath);
  } finally {
    // 清理临时文件
    rimraf.sync(workDir);
  }
};

// 路由处理
app.get('/svg.image', async (req, res) => {
  try {
    console.log('--', req.query)
    const latex = decodeURIComponent(req.query.latex || '');
    console.log(latex)
    const sanitized = sanitizeLatex(latex);
    
    if (!sanitized) {
      return res.status(400).send('Invalid LaTeX input');
    }

    const svgStream = await renderLatex(sanitized);
    res.set('Content-Type', 'image/svg+xml');
    svgStream.pipe(res);
  } catch (err) {
    console.error(`Render Error: ${err.message}`);
    res.status(500).send('Server Error');
  }
});

// 启动服务
app.listen(port, () => {
  console.log(`Server running at http://localhost:${port}`);
});