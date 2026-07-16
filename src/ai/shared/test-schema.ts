export const MAX_QUESTION_LENGTH = 180;

export const MEMMASTER_TESTS_JSON_SCHEMA = {
	type: 'object',
	additionalProperties: false,
	properties: {
		tests: {
			type: 'array',
			minItems: 0,
			items: {
				type: 'object',
				additionalProperties: false,
				properties: {
					question: { type: 'string', maxLength: MAX_QUESTION_LENGTH },
					options: {
						type: 'array',
						minItems: 4,
						maxItems: 4,
						items: {
							type: 'object',
							additionalProperties: false,
							properties: {
								id: { type: 'string', enum: ['A', 'B', 'C', 'D'] },
								text: { type: 'string' },
							},
							required: ['id', 'text'],
						},
					},
					correctOptionId: { type: 'string', enum: ['A', 'B', 'C', 'D'] },
					explanation: { type: 'string' },
				},
				required: ['question', 'options', 'correctOptionId', 'explanation'],
			},
		},
	},
	required: ['tests'],
};
