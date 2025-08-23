// Input sanitization and validation utilities
export const sanitize = {
  email(email) {
    if (!email || typeof email !== 'string') return null;
    
    // Basic email validation and cleaning
    const cleaned = email.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    
    return emailRegex.test(cleaned) ? cleaned : null;
  },
  
  phone(phone) {
    if (!phone || typeof phone !== 'string') return null;
    
    // Remove all non-digits except + at the beginning
    let cleaned = phone.replace(/[^\d+]/g, '');
    
    // Handle different phone formats
    if (cleaned.startsWith('+')) {
      // International format
      return cleaned.length >= 10 && cleaned.length <= 15 ? cleaned : null;
    } else if (cleaned.length === 10) {
      // US format without country code
      return `+1${cleaned}`;
    } else if (cleaned.length === 11 && cleaned.startsWith('1')) {
      // US format with country code
      return `+${cleaned}`;
    }
    
    return null;
  },
  
  name(name) {
    if (!name || typeof name !== 'string') return null;
    
    // Remove excessive whitespace and special characters
    const cleaned = name
      .replace(/[<>]/g, '') // Remove potential HTML tags
      .replace(/\s+/g, ' ') // Normalize whitespace
      .trim();
    
    // Limit length to prevent abuse
    return cleaned.length > 0 && cleaned.length <= 100 ? cleaned : null;
  },
  
  company(company) {
    if (!company || typeof company !== 'string') return null;
    
    const cleaned = company
      .replace(/[<>]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    
    return cleaned.length > 0 && cleaned.length <= 200 ? cleaned : null;
  },
  
  intent(intent) {
    if (!intent || typeof intent !== 'string') return null;
    
    const validIntents = ['bookkeeping', 'catchup', 'both'];
    const cleaned = intent.trim().toLowerCase();
    
    return validIntents.includes(cleaned) ? cleaned : null;
  },
  
  transcript(text) {
    if (!text || typeof text !== 'string') return '';
    
    // Remove any potential script injection attempts
    return text
      .replace(/<script[^>]*>.*?<\/script>/gi, '')
      .replace(/javascript:/gi, '')
      .replace(/on\w+\s*=/gi, '')
      .slice(0, 10000); // Limit transcript length
  }
};