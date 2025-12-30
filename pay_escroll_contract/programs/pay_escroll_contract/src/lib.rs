use anchor_lang::prelude::*;
use anchor_lang::system_program;
use solana_program::keccak::hash as keccak_hash;

declare_id!("7Swci6comTa61zyXD1MnX2otJnq36PLwjQP8iuF7ZUqj");

#[program]
pub mod pay_escroll_contract {
    use super::*;

    pub fn create_request(ctx: Context<CreateRequest>, request_id: [u8; 32], secret_hash: [u8; 32], amount: u64) -> Result<()> {
        let escrow = &mut ctx.accounts.escrow;
        escrow.request_id = request_id;
        escrow.secret_hash = secret_hash;
        escrow.amount = amount;
        escrow.paid = false;
        escrow.bump = ctx.bumps.escrow;
        Ok(())
    }

    pub fn pay(ctx: Context<Pay>, _request_id: [u8; 32]) -> Result<()> {
        let escrow = &ctx.accounts.escrow;
        require!(!escrow.paid, EscrowError::AlreadyPaid);
        let amount = escrow.amount;
        
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.payer.to_account_info(),
                    to: ctx.accounts.escrow.to_account_info(),
                },
            ),
            amount,
        )?;
        
        let escrow = &mut ctx.accounts.escrow;
        escrow.paid = true;
        Ok(())
    }

    pub fn sweep(ctx: Context<Sweep>, _request_id: [u8; 32], secret: [u8; 32]) -> Result<()> {
        let escrow = &ctx.accounts.escrow;
        require!(escrow.paid, EscrowError::NotPaid);
        
        let hash = keccak_hash(&secret);
        require!(hash.0 == escrow.secret_hash, EscrowError::InvalidSecret);

        let escrow_lamports = escrow.to_account_info().lamports();
        let rent_exempt = Rent::get()?.minimum_balance(Escrow::INIT_SPACE + 8);
        let withdrawable = escrow_lamports.saturating_sub(rent_exempt);
        
        **ctx.accounts.escrow.to_account_info().try_borrow_mut_lamports()? -= withdrawable;
        **ctx.accounts.receiver.to_account_info().try_borrow_mut_lamports()? += withdrawable;
        Ok(())
    }

    pub fn close(ctx: Context<Close>, _request_id: [u8; 32], secret: [u8; 32]) -> Result<()> {
        let escrow = &ctx.accounts.escrow;
        let hash = keccak_hash(&secret);
        require!(hash.0 == escrow.secret_hash, EscrowError::InvalidSecret);
        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(request_id: [u8; 32])]
pub struct CreateRequest<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(
        init,
        payer = creator,
        space = 8 + Escrow::INIT_SPACE,
        seeds = [b"escrow", request_id.as_ref()],
        bump
    )]
    pub escrow: Account<'info, Escrow>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(request_id: [u8; 32])]
pub struct Pay<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        seeds = [b"escrow", request_id.as_ref()],
        bump = escrow.bump
    )]
    pub escrow: Account<'info, Escrow>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(request_id: [u8; 32])]
pub struct Sweep<'info> {
    #[account(mut)]
    /// CHECK: Receiver can be any wallet - verified by secret
    pub receiver: UncheckedAccount<'info>,
    #[account(
        mut,
        seeds = [b"escrow", request_id.as_ref()],
        bump = escrow.bump
    )]
    pub escrow: Account<'info, Escrow>,
}

#[derive(Accounts)]
#[instruction(request_id: [u8; 32])]
pub struct Close<'info> {
    #[account(mut)]
    /// CHECK: Receiver verified by secret
    pub receiver: UncheckedAccount<'info>,
    #[account(
        mut,
        close = receiver,
        seeds = [b"escrow", request_id.as_ref()],
        bump = escrow.bump
    )]
    pub escrow: Account<'info, Escrow>,
}

#[account]
#[derive(InitSpace)]
pub struct Escrow {
    pub request_id: [u8; 32],
    pub secret_hash: [u8; 32],
    pub amount: u64,
    pub paid: bool,
    pub bump: u8,
}

#[error_code]
pub enum EscrowError {
    #[msg("Already paid")]
    AlreadyPaid,
    #[msg("Not paid yet")]
    NotPaid,
    #[msg("Invalid secret")]
    InvalidSecret,
}
