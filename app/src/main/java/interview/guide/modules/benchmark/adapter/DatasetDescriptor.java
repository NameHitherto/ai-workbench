package interview.guide.modules.benchmark.adapter;

/**
 * 基准数据集元信息描述（由各 BenchmarkAdapter 声明）。
 *
 * @param benchmarkCode 基准编码（如 LOGIQA2）
 * @param task 子任务（如 MRC / NLI）
 * @param language 语言代码（如 en / zh）
 * @param split 数据集切分（如 test / dev / train）
 * @param displayName 前端展示名
 * @param relativePath 相对数据源根目录的路径
 * @param license 数据集许可证
 * @param defaultRecommended 前端默认推荐勾选导入
 */
public record DatasetDescriptor(
    String benchmarkCode,
    String task,
    String language,
    String split,
    String displayName,
    String relativePath,
    String license,
    boolean defaultRecommended) {
}
