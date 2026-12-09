package interview.guide.modules.benchmark.adapter;

/** Prompt 模板标识与版本号（写入 Run 快照以保证可复现）。 */
public record PromptSpec(String templateName, String version) {
}
