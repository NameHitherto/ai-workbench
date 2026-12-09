package interview.guide.modules.benchmark.adapter;

/** 规则答案抽取结果。 */
public record AnswerExtraction(String predictedAnswer, boolean parsed, String matchedRule) {
}
