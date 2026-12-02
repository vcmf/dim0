// Pinned public catalog from backend/topix/models.yml at ed3abc37. Suggestions, not a live availability claim.
import type { PublicModel } from "../types/model-catalog"

export const jazzPublicModelCatalog: PublicModel[] = [
  {
    "id": "gpt-5.5",
    "label": "GPT-5.5",
    "family": "openai",
    "tier": "pro",
    "vision": true,
    "routes": [
      {
        "via": "openai",
        "model": "gpt-5.5"
      },
      {
        "via": "openrouter",
        "model": "openai/gpt-5.5"
      }
    ]
  },
  {
    "id": "gpt-5.5-pro",
    "label": "GPT-5.5 Pro",
    "family": "openai",
    "tier": "pro",
    "vision": true,
    "routes": [
      {
        "via": "openai",
        "model": "gpt-5.5-pro"
      },
      {
        "via": "openrouter",
        "model": "openai/gpt-5.5-pro"
      }
    ]
  },
  {
    "id": "gpt-5.4",
    "label": "GPT-5.4",
    "family": "openai",
    "tier": "pro",
    "vision": true,
    "routes": [
      {
        "via": "openai",
        "model": "gpt-5.4"
      },
      {
        "via": "openrouter",
        "model": "openai/gpt-5.4"
      }
    ]
  },
  {
    "id": "deepseek-v4.1-flash",
    "label": "DeepSeek V4.1 Flash",
    "family": "deepseek",
    "tier": "lite",
    "vision": true,
    "routes": [
      {
        "via": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash:nitro"
      }
    ]
  },
  {
    "id": "gpt-5.4-mini",
    "label": "GPT-5.4 Mini",
    "family": "openai",
    "tier": "lite",
    "vision": true,
    "routes": [
      {
        "via": "openai",
        "model": "gpt-5.4-mini"
      },
      {
        "via": "openrouter",
        "model": "openai/gpt-5.4-mini"
      }
    ]
  },
  {
    "id": "gpt-5.4-nano",
    "label": "GPT-5.4 Nano",
    "family": "openai",
    "tier": "lite",
    "vision": true,
    "routes": [
      {
        "via": "openai",
        "model": "gpt-5.4-nano"
      },
      {
        "via": "openrouter",
        "model": "openai/gpt-5.4-nano"
      }
    ]
  },
  {
    "id": "claude-opus-4.8",
    "label": "Claude Opus 4.8",
    "family": "anthropic",
    "tier": "pro",
    "vision": true,
    "routes": [
      {
        "via": "anthropic",
        "model": "claude-opus-4-8"
      },
      {
        "via": "openrouter",
        "model": "anthropic/claude-opus-4.8"
      }
    ]
  },
  {
    "id": "claude-sonnet-4.6",
    "label": "Claude Sonnet 4.6",
    "family": "anthropic",
    "tier": "pro",
    "vision": true,
    "routes": [
      {
        "via": "anthropic",
        "model": "claude-sonnet-4-6"
      },
      {
        "via": "openrouter",
        "model": "anthropic/claude-sonnet-4.6"
      }
    ]
  },
  {
    "id": "claude-haiku-4.5",
    "label": "Claude Haiku 4.5",
    "family": "anthropic",
    "tier": "lite",
    "vision": true,
    "routes": [
      {
        "via": "anthropic",
        "model": "claude-haiku-4-5"
      },
      {
        "via": "openrouter",
        "model": "anthropic/claude-haiku-4.5"
      }
    ]
  },
  {
    "id": "glm-5.3-flashx",
    "label": "GLM 5.3 FlashX",
    "family": "z-ai",
    "tier": "pro",
    "vision": true,
    "routes": [
      {
        "via": "openrouter",
        "model": "z-ai/glm-5.3-flashx:nitro"
      }
    ]
  },
  {
    "id": "glm-5.3-flash",
    "label": "GLM 5.3 Flash",
    "family": "z-ai",
    "tier": "lite",
    "vision": true,
    "routes": [
      {
        "via": "openrouter",
        "model": "z-ai/glm-5.3-flash:nitro"
      }
    ]
  },
  {
    "id": "gemma-4-31b",
    "label": "Gemma 4 31B",
    "family": "google",
    "tier": "lite",
    "vision": true,
    "routes": [
      {
        "via": "openrouter",
        "model": "google/gemma-4-31b-it:nitro"
      }
    ]
  },
  {
    "id": "gemma-4-26b",
    "label": "Gemma 4 26B",
    "family": "google",
    "tier": "lite",
    "vision": true,
    "routes": [
      {
        "via": "openrouter",
        "model": "google/gemma-4-26b-a4b-it:nitro"
      }
    ]
  },
  {
    "id": "qwen3.6-plus",
    "label": "Qwen3.6 Plus",
    "family": "qwen",
    "tier": "pro",
    "vision": true,
    "routes": [
      {
        "via": "openrouter",
        "model": "qwen/qwen3.6-plus:nitro"
      }
    ]
  },
  {
    "id": "mistral-medium-3.5",
    "label": "Mistral Medium 3.5",
    "family": "mistralai",
    "tier": "lite",
    "vision": true,
    "routes": [
      {
        "via": "mistral",
        "model": "mistral-medium-latest"
      },
      {
        "via": "openrouter",
        "model": "mistralai/mistral-medium-3-5:nitro"
      }
    ]
  },
  {
    "id": "kimi-k3",
    "label": "Kimi K3",
    "family": "moonshotai",
    "tier": "pro",
    "vision": true,
    "routes": [
      {
        "via": "openrouter",
        "model": "moonshotai/kimi-k3:nitro"
      }
    ]
  }
]
