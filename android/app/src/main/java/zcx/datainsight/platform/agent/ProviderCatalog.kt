package zcx.datainsight.platform.agent

/** 服务商分组：选择清单按组展示，国内厂商在前。 */
enum class ProviderGroup(val label: String) {
    DOMESTIC("国内厂商"),
    INTERNATIONAL("国际厂商"),
    LOCAL("本机服务"),
    CUSTOM("自定义"),
}

/** 计费/接入方式：同一厂商的按量付费与订阅 Plan 必须分开呈现，不能混用端点与 Key。 */
enum class ProviderBilling(val label: String, val short: String) {
    PAY_AS_YOU_GO("按量付费", "按量"),
    PLAN("订阅 Plan", "Plan"),
    FREE("本机免费", "本机"),
    CUSTOM("自定义", "自定义"),
}

/** 模型服务商目录：配置面只填地址、模型与 Key，分析页消费已配置档案。 */
data class ModelProvider(
    val id: String,
    val label: String,
    val baseUrl: String,
    val defaultModel: String,
    val requiresKey: Boolean = true,
    val group: ProviderGroup = ProviderGroup.DOMESTIC,
    /** 厂商名：同一厂商的多种接入（按量/Plan/不同端点）在清单里先归到厂商，再分接入方式。 */
    val vendor: String = label,
    val billing: ProviderBilling = ProviderBilling.PAY_AS_YOU_GO,
    /** false = 当前应用协议面还不支持（如 Anthropic Messages），清单里如实标注、不可选。 */
    val supported: Boolean = true,
    val note: String? = null,
    /** true = 是否必须 Key 由服务端决定，编辑面仍保留可选 Key 输入。 */
    val keyOptional: Boolean = false,
)

/**
 * 预设来源：Plutrol `provider-presets.ts` 的厂商/接入方式清单 + 各厂商 2026-12 官方文档。
 * 名称优先官方中文名；模型名只是默认提示，用户可改。
 */
object ProviderCatalog {
    val providers: List<ModelProvider> = listOf(
        // —— 国内厂商 ——
        ModelProvider("qwen", "阿里云百炼（Qwen 按量付费）", "https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen3.8-flash", vendor = "阿里云百炼"),
        ModelProvider(
            "qwen-token-plan", "阿里云百炼（Qwen Token Plan）",
            "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1", "deepseek-v4.1-flash-1017",
            vendor = "阿里云百炼", billing = ProviderBilling.PLAN,
        ),
        ModelProvider(
            "qwen-coding-plan", "阿里云百炼（Qwen Coding Plan）",
            "https://coding.dashscope.aliyuncs.com/v1", "qwen3.8-flash",
            vendor = "阿里云百炼", billing = ProviderBilling.PLAN,
        ),
        ModelProvider("zhipu", "智谱（GLM）", "https://open.bigmodel.cn/api/paas/v4", "glm-5.3", vendor = "智谱"),
        ModelProvider("doubao", "火山方舟（豆包）", "https://ark.cn-beijing.volces.com/api/v3", "doubao-seed-2-1-pro-260915", vendor = "火山方舟"),
        ModelProvider("hunyuan", "腾讯混元（旧版端点）", "https://api.hunyuan.cloud.tencent.com/v1", "hy4-flash", vendor = "腾讯混元"),
        ModelProvider("tencent-tokenhub", "腾讯云 TokenHub（混元）", "https://tokenhub.tencentmaas.com/v1", "hy4", vendor = "腾讯混元"),
        ModelProvider("qianfan", "百度智能云千帆（文心）", "https://qianfan.baidubce.com/v2", "ernie-5.0", vendor = "百度智能云"),
        ModelProvider("stepfun", "阶跃星辰（StepFun 按量付费）", "https://api.stepfun.com/v1", "step-3.7-flash", vendor = "阶跃星辰"),
        ModelProvider(
            "stepfun-plan", "阶跃星辰（Step Plan 订阅）", "https://api.stepfun.com/step_plan/v1", "step-5",
            vendor = "阶跃星辰", billing = ProviderBilling.PLAN,
        ),
        ModelProvider("kimi", "月之暗面（Kimi）", "https://api.moonshot.cn/v1", "kimi-k3.1-pro", vendor = "月之暗面"),
        ModelProvider("minimax", "MiniMax（稀宇科技）", "https://api.minimax.cn/v1", "MiniMax-M4", vendor = "MiniMax"),
        ModelProvider("deepseek", "深度求索（DeepSeek）", "https://api.deepseek.com/v1", "deepseek-flash", vendor = "深度求索"),
        ModelProvider("siliconflow", "硅基流动（SiliconFlow）", "https://api.siliconflow.cn/v1", "Pro/deepseek-ai/DeepSeek-R1", vendor = "硅基流动"),
        ModelProvider("spark", "讯飞星火（经典）", "https://spark-api-open.xf-yun.com/v1", "4.0Ultra", vendor = "讯飞"),
        ModelProvider("spark-x2", "讯飞星火（X2）", "https://spark-api-open.xf-yun.com/agent/v1", "spark-x", vendor = "讯飞"),
        ModelProvider("baichuan", "百川智能", "https://api.baichuan-ai.com/v1", "Baichuan4-Turbo", vendor = "百川智能"),
        ModelProvider("sensenova", "商汤日日新（开放平台）", "https://token.sensenova.cn/v1", "sensenova-6.8-flash", vendor = "商汤"),
        ModelProvider(
            "sensenova-enterprise", "商汤日日新（企业 ModelStudio）",
            "https://api.sensenova.cn/compatible-mode/v2", "SenseChat-5", vendor = "商汤",
        ),
        ModelProvider("yi", "零一万物（Yi）", "https://api.lingyiwanwu.com/v1", "yi-lightning", vendor = "零一万物"),
        ModelProvider("modelscope", "魔搭 ModelScope", "https://api-inference.modelscope.cn/v1", "Qwen/Qwen3.5-27B", vendor = "魔搭"),
        // —— 国际厂商 ——
        ModelProvider(
            "openai", "OpenAI", "https://api.openai.com/v1", "gpt-5.4-mini",
            group = ProviderGroup.INTERNATIONAL, vendor = "OpenAI",
        ),
        ModelProvider(
            "anthropic", "Anthropic Claude（需 Messages 协议）", "https://api.anthropic.com", "claude-sonnet-5",
            group = ProviderGroup.INTERNATIONAL, vendor = "Anthropic", supported = false,
            note = "当前应用仅支持 OpenAI 兼容协议；Anthropic 走 Messages 协议，需另立通道，暂不可用。",
        ),
        ModelProvider(
            "gemini", "Google Gemini", "https://generativelanguage.googleapis.com/v1beta/openai/",
            "gemini-3.8-flash", group = ProviderGroup.INTERNATIONAL, vendor = "Google",
        ),
        ModelProvider(
            "openrouter", "OpenRouter", "https://openrouter.ai/api/v1", "openai/gpt-5.4-mini",
            group = ProviderGroup.INTERNATIONAL, vendor = "OpenRouter",
        ),
        ModelProvider(
            "groq", "Groq", "https://api.groq.com/openai/v1", "openai/gpt-oss-120b",
            group = ProviderGroup.INTERNATIONAL, vendor = "Groq",
        ),
        ModelProvider(
            "mistral", "Mistral AI", "https://api.mistral.ai/v1", "mistral-large-latest",
            group = ProviderGroup.INTERNATIONAL, vendor = "Mistral AI",
        ),
        ModelProvider("xai", "xAI（Grok）", "https://api.x.ai/v1", "grok-4.6", group = ProviderGroup.INTERNATIONAL, vendor = "xAI"),
        ModelProvider(
            "opencode-zen", "OpenCode Zen（按量付费）", "https://opencode.ai/inference/openai/v1", "gpt-5.4-mini",
            group = ProviderGroup.INTERNATIONAL, vendor = "OpenCode",
        ),
        ModelProvider(
            "opencode-go", "OpenCode Go（订阅套餐）", "https://opencode.ai/inference/go/openai/v1", "glm-5.3-flash",
            group = ProviderGroup.INTERNATIONAL, vendor = "OpenCode", billing = ProviderBilling.PLAN,
        ),
        ModelProvider(
            "together", "Together AI", "https://api.together.ai/v1", "meta-llama/Llama-3.3-70B-Instruct-Turbo",
            group = ProviderGroup.INTERNATIONAL, vendor = "Together AI",
        ),
        ModelProvider(
            "fireworks", "Fireworks AI", "https://api.fireworks.ai/inference/v1",
            "accounts/fireworks/models/llama-v3p3-70b-instruct", group = ProviderGroup.INTERNATIONAL, vendor = "Fireworks AI",
        ),
        ModelProvider(
            "deepinfra", "DeepInfra", "https://api.deepinfra.com/v1/openai", "deepseek-ai/DeepSeek-V4-Flash",
            group = ProviderGroup.INTERNATIONAL, vendor = "DeepInfra",
        ),
        ModelProvider(
            "perplexity", "Perplexity", "https://api.perplexity.ai", "sonar-pro",
            group = ProviderGroup.INTERNATIONAL, vendor = "Perplexity",
        ),
        ModelProvider(
            "cohere", "Cohere", "https://api.cohere.ai/compatibility/v1", "command-a-plus-05-2026",
            group = ProviderGroup.INTERNATIONAL, vendor = "Cohere",
        ),
        ModelProvider(
            "nvidia", "NVIDIA NIM", "https://integrate.api.nvidia.com/v1", "nvidia/nemotron-3-ultra-550b-a55b",
            group = ProviderGroup.INTERNATIONAL, vendor = "NVIDIA",
        ),
        ModelProvider(
            "cerebras", "Cerebras", "https://api.cerebras.ai/v1", "gpt-oss-120b",
            group = ProviderGroup.INTERNATIONAL, vendor = "Cerebras",
        ),
        // —— 本机服务 ——
        ModelProvider(
            "ollama", "本机 Ollama", "http://127.0.0.1:11434/v1", "llama3.2",
            false, ProviderGroup.LOCAL, "本机", ProviderBilling.FREE,
        ),
        ModelProvider(
            "lmstudio", "本机 LM Studio", "http://127.0.0.1:1234/v1", "local-model",
            false, ProviderGroup.LOCAL, "本机", ProviderBilling.FREE,
        ),
        ModelProvider(
            "vllm", "本机 vLLM", "http://127.0.0.1:8000/v1", "local-model",
            false, ProviderGroup.LOCAL, "本机", ProviderBilling.FREE,
        ),
        ModelProvider(
            "llamacpp", "本机 llama.cpp", "http://127.0.0.1:8080/v1", "local-model",
            false, ProviderGroup.LOCAL, "本机", ProviderBilling.FREE,
        ),
        // —— 自定义 ——
        ModelProvider(
            "custom", "自定义 OpenAI 兼容服务", "", "",
            false, ProviderGroup.CUSTOM, "自定义", ProviderBilling.CUSTOM,
            keyOptional = true,
        ),
    )

    fun of(id: String): ModelProvider? = providers.firstOrNull { it.id == id }

    /** 同一分组内按厂商聚合（保持目录顺序）；单接入厂商与多接入厂商都走这一份口径。 */
    fun vendorsOf(group: ProviderGroup): List<Pair<String, List<ModelProvider>>> {
        val byVendor = linkedMapOf<String, MutableList<ModelProvider>>()
        providers.filter { it.group == group }.forEach { byVendor.getOrPut(it.vendor) { mutableListOf() } += it }
        return byVendor.map { (vendor, items) -> vendor to items }
    }
}
