// TEST-CUST-PROFILE-FIELDS: the Profile asks for what the employment type needs. Synthetic data only.
import { EMPLOYMENT_TYPES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { incomeLabelFor, profilePlanFor } from './profile-fields';

describe('TEST-CUST-PROFILE-FIELDS employment-specific questions', () => {
  it('TEST-CUST-PROFILE-FIELDS-01 a salaried customer is asked about the company and months in the job, not business name, GSTIN or Udyam', () => {
    const plan = profilePlanFor('SALARIED');
    expect(plan.fields).toEqual(['employerName', 'vintageMonths']);
    expect(plan.fields).not.toContain('businessName');
    expect(plan.fields).not.toContain('gstin');
    expect(plan.fields).not.toContain('udyamNumber');
    expect(plan.labels.employerName).toBe('Company name (employer)');
    expect(incomeLabelFor('SALARIED')).toBe('Monthly salary, take-home (₹)');
  });

  it('TEST-CUST-PROFILE-FIELDS-02 a self-employed business is asked for business name, months, GSTIN and Udyam, and no employer', () => {
    const plan = profilePlanFor('SELF_EMPLOYED_BUSINESS');
    expect(plan.fields).toEqual(['businessName', 'vintageMonths', 'gstin', 'udyamNumber']);
    expect(plan.fields).not.toContain('employerName');
  });

  it('TEST-CUST-PROFILE-FIELDS-03 a self-employed professional is asked for the practice, months and GSTIN, not Udyam or an employer', () => {
    expect(profilePlanFor('SELF_EMPLOYED_PROFESSIONAL').fields).toEqual([
      'businessName',
      'vintageMonths',
      'gstin',
    ]);
  });

  it('TEST-CUST-PROFILE-FIELDS-04 retired, homemaker, student and other are asked no job or business details', () => {
    for (const type of ['RETIRED', 'HOMEMAKER', 'STUDENT', 'OTHER']) {
      expect(profilePlanFor(type).fields, type).toEqual([]);
    }
    expect(incomeLabelFor('RETIRED')).toBe('Monthly pension and other income (₹)');
    expect(incomeLabelFor('STUDENT')).toBe('Monthly income (₹)');
  });

  it('TEST-CUST-PROFILE-FIELDS-05 with no employment type chosen there is a hint and no job or business field; every API type has a plan', () => {
    for (const none of ['', null, undefined]) {
      const plan = profilePlanFor(none);
      expect(plan.fields).toEqual([]);
      expect(plan.hint).toMatch(/employment type/);
    }
    for (const type of EMPLOYMENT_TYPES) expect(profilePlanFor(type).hint, type).toBeNull();
  });
});
