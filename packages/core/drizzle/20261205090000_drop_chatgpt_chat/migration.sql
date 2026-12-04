-- ChatGPT Chat (a ChatGPT browser window on the person's computer) was removed: its personal providers and their cached models go.
DELETE FROM `model_cache` WHERE `provider_id` IN (SELECT `id` FROM `personal_providers` WHERE `type` = 'chatgpt-chat');
--> statement-breakpoint
DELETE FROM `personal_providers` WHERE `type` = 'chatgpt-chat';
