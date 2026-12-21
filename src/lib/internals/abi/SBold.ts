// SBOLD vault contract ABI
// External vault managed by K3 Capital for yield-bearing BOLD deposits

export const SBoldAbi = [
	// ERC-20 standard functions
	{
		type: 'function',
		name: 'name',
		inputs: [],
		outputs: [{ type: 'string' }],
		stateMutability: 'view'
	},
	{
		type: 'function',
		name: 'symbol',
		inputs: [],
		outputs: [{ type: 'string' }],
		stateMutability: 'view'
	},
	{
		type: 'function',
		name: 'decimals',
		inputs: [],
		outputs: [{ type: 'uint8' }],
		stateMutability: 'view'
	},
	{
		type: 'function',
		name: 'totalSupply',
		inputs: [],
		outputs: [{ type: 'uint256' }],
		stateMutability: 'view'
	},
	{
		type: 'function',
		name: 'balanceOf',
		inputs: [{ name: 'account', type: 'address' }],
		outputs: [{ type: 'uint256' }],
		stateMutability: 'view'
	},
	{
		type: 'function',
		name: 'allowance',
		inputs: [
			{ name: 'owner', type: 'address' },
			{ name: 'spender', type: 'address' }
		],
		outputs: [{ type: 'uint256' }],
		stateMutability: 'view'
	},
	{
		type: 'function',
		name: 'approve',
		inputs: [
			{ name: 'spender', type: 'address' },
			{ name: 'amount', type: 'uint256' }
		],
		outputs: [{ type: 'bool' }],
		stateMutability: 'nonpayable'
	},
	{
		type: 'function',
		name: 'transfer',
		inputs: [
			{ name: 'to', type: 'address' },
			{ name: 'amount', type: 'uint256' }
		],
		outputs: [{ type: 'bool' }],
		stateMutability: 'nonpayable'
	},
	{
		type: 'function',
		name: 'transferFrom',
		inputs: [
			{ name: 'from', type: 'address' },
			{ name: 'to', type: 'address' },
			{ name: 'amount', type: 'uint256' }
		],
		outputs: [{ type: 'bool' }],
		stateMutability: 'nonpayable'
	},
	// Vault-specific functions
	{
		type: 'function',
		name: 'calcFragments',
		inputs: [],
		outputs: [
			{ type: 'uint256' }, // totalBold
			{ type: 'uint256' }, // fragment1
			{ type: 'uint256' }, // fragment2
			{ type: 'uint256' } // fragment3
		],
		stateMutability: 'view'
	},
	{
		type: 'function',
		name: 'convertToAssets',
		inputs: [{ name: 'shares', type: 'uint256' }],
		outputs: [{ type: 'uint256' }],
		stateMutability: 'view'
	},
	{
		type: 'function',
		name: 'convertToShares',
		inputs: [{ name: 'assets', type: 'uint256' }],
		outputs: [{ type: 'uint256' }],
		stateMutability: 'view'
	},
	{
		type: 'function',
		name: 'deposit',
		inputs: [
			{ name: 'assets', type: 'uint256' },
			{ name: 'receiver', type: 'address' }
		],
		outputs: [{ type: 'uint256' }],
		stateMutability: 'nonpayable'
	},
	{
		type: 'function',
		name: 'getSBoldRate',
		inputs: [],
		outputs: [{ type: 'uint256' }],
		stateMutability: 'view'
	},
	{
		type: 'function',
		name: 'maxDeposit',
		inputs: [{ name: 'account', type: 'address' }],
		outputs: [{ type: 'uint256' }],
		stateMutability: 'view'
	},
	{
		type: 'function',
		name: 'maxWithdraw',
		inputs: [{ name: 'owner', type: 'address' }],
		outputs: [{ type: 'uint256' }],
		stateMutability: 'view'
	},
	{
		type: 'function',
		name: 'maxRedeem',
		inputs: [{ name: 'owner', type: 'address' }],
		outputs: [{ type: 'uint256' }],
		stateMutability: 'view'
	},
	{
		type: 'function',
		name: 'previewDeposit',
		inputs: [{ name: 'assets', type: 'uint256' }],
		outputs: [{ type: 'uint256' }],
		stateMutability: 'view'
	},
	{
		type: 'function',
		name: 'previewRedeem',
		inputs: [{ name: 'shares', type: 'uint256' }],
		outputs: [{ type: 'uint256' }],
		stateMutability: 'view'
	},
	{
		type: 'function',
		name: 'previewWithdraw',
		inputs: [{ name: 'assets', type: 'uint256' }],
		outputs: [{ type: 'uint256' }],
		stateMutability: 'view'
	},
	{
		type: 'function',
		name: 'redeem',
		inputs: [
			{ name: 'shares', type: 'uint256' },
			{ name: 'receiver', type: 'address' },
			{ name: 'owner', type: 'address' }
		],
		outputs: [{ type: 'uint256' }],
		stateMutability: 'nonpayable'
	},
	{
		type: 'function',
		name: 'withdraw',
		inputs: [
			{ name: 'assets', type: 'uint256' },
			{ name: 'receiver', type: 'address' },
			{ name: 'owner', type: 'address' }
		],
		outputs: [{ type: 'uint256' }],
		stateMutability: 'nonpayable'
	},
	{
		type: 'function',
		name: 'sps',
		inputs: [{ name: 'index', type: 'uint256' }],
		outputs: [
			{ name: 'sp', type: 'address' },
			{ name: 'weight', type: 'uint256' },
			{ name: 'coll', type: 'address' }
		],
		stateMutability: 'view'
	},
	// Events
	{
		type: 'event',
		name: 'Deposit',
		inputs: [
			{ name: 'sender', type: 'address', indexed: true },
			{ name: 'owner', type: 'address', indexed: true },
			{ name: 'assets', type: 'uint256', indexed: false },
			{ name: 'shares', type: 'uint256', indexed: false }
		]
	},
	{
		type: 'event',
		name: 'Withdraw',
		inputs: [
			{ name: 'sender', type: 'address', indexed: true },
			{ name: 'receiver', type: 'address', indexed: true },
			{ name: 'owner', type: 'address', indexed: true },
			{ name: 'assets', type: 'uint256', indexed: false },
			{ name: 'shares', type: 'uint256', indexed: false }
		]
	},
	{
		type: 'event',
		name: 'Transfer',
		inputs: [
			{ name: 'from', type: 'address', indexed: true },
			{ name: 'to', type: 'address', indexed: true },
			{ name: 'value', type: 'uint256', indexed: false }
		]
	},
	{
		type: 'event',
		name: 'Approval',
		inputs: [
			{ name: 'owner', type: 'address', indexed: true },
			{ name: 'spender', type: 'address', indexed: true },
			{ name: 'value', type: 'uint256', indexed: false }
		]
	},

	// What the vault refuses a deposit or a redemption with
	{ type: 'error', name: 'EnforcedPause', inputs: [] },
	{ type: 'error', name: 'CollOverLimit', inputs: [] },
	{
		type: 'error',
		name: 'ERC4626ExceededMaxRedeem',
		inputs: [
			{ name: 'owner', type: 'address' },
			{ name: 'shares', type: 'uint256' },
			{ name: 'max', type: 'uint256' }
		]
	}
] as const;
